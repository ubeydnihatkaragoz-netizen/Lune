"""lrclib.net uzerinden 3 asamali akilli soz arama, LRC/Enhanced LRC ayristirma, SQLite onbellek ve ofset."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import sqlite3
import threading
import time
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Callable, Optional

import aiohttp

from core.lyrics_providers import BetterLyricsProvider, get_with_backoff, lrclib_record

log = logging.getLogger("lunewin.lyrics")

API = "https://lrclib.net/api"
USER_AGENT = "LuneWin/4.0 (+https://github.com/lunewin)"
NEGATIVE_TTL = 24 * 3600
OFFSET_LIMIT = 2000

# ------------------------------------------------------------------ Sanitizer
_NOISE = (
    r"remaster(?:ed)?(?:\s*\d{2,4})?|\d{4}\s*remaster(?:ed)?|feat\.?[^)\]]*|ft\.?[^)\]]*|featuring[^)\]]*|"
    r"official(?:\s+(?:music\s+)?(?:video|audio|lyric\s+video|visualizer))?|music\s+video|lyric(?:s)?(?:\s+video)?|"
    r"video|audio|visuali[sz]er|hd|hq|4k|radio\s*edit|radio\s*version|single\s*version|album\s*version|"
    r"slowed(?:\s*(?:\+|and|&)?\s*reverb)?|sped\s*up|reverb|nightcore|bass\s*boosted|"
    r"live(?:\s+(?:at|from|in)[^)\]]*)?|acoustic(?:\s+version)?|mono|stereo|explicit|clean|"
    r"deluxe(?:\s+edition)?|bonus\s+track|extended(?:\s+(?:mix|version))?|original\s+mix|"
    r"with\s+lyrics|lyrics?\s+on\s+screen|prod\.?[^)\]]*"
)
_BRACKETED = re.compile(r"[\(\[\{]\s*(?:" + _NOISE + r")(?:\s+(?:version|edit|mix))?\s*[\)\]\}]", re.IGNORECASE)
_DASH_TAIL = re.compile(
    r"\s+[-–—]\s+(?:" + _NOISE + r")(?:\s+(?:version|edit|mix))?(?:\s+[-–—].*)?\s*$", re.IGNORECASE
)
_INLINE_FEAT = re.compile(r"\s+(?:feat\.?|ft\.?|featuring)\s+.+$", re.IGNORECASE)
_SPACES = re.compile(r"\s+")
_TOPIC = re.compile(r"\s*-\s*topic\s*$", re.IGNORECASE)
_VEVO = re.compile(r"vevo$", re.IGNORECASE)
_ARTIST_SPLIT = re.compile(r"\s*(?:,|&|;|\band\b|\bve\b|\bx\b|/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*", re.IGNORECASE)


def sanitize_title(title: str) -> str:
    text = title or ""
    for _ in range(3):
        before = text
        text = _BRACKETED.sub(" ", text)
        text = _DASH_TAIL.sub("", text)
        if text == before:
            break
    text = _INLINE_FEAT.sub("", text)
    text = re.sub(r"\s+[-–—]\s*$", "", text)
    return _SPACES.sub(" ", text).strip()


def sanitize_artist(artist: str) -> str:
    text = _TOPIC.sub("", artist or "").strip()
    first = _ARTIST_SPLIT.split(text, maxsplit=1)[0].strip()
    first = _VEVO.sub("", first).strip()
    return first or text


def _norm(text: str) -> str:
    text = re.sub(r"[^\w\s]", " ", (text or "").casefold())
    return _SPACES.sub(" ", text).strip()


def song_key(title: str, artist: str) -> str:
    base = _norm(sanitize_title(title)) + "|" + _norm(sanitize_artist(artist))
    return hashlib.sha1(base.encode("utf-8")).hexdigest()[:20]


# ------------------------------------------------------------------ LRC parser
_TS = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")
_WORD_TS = re.compile(r"<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>")


def _to_ms(mm: str, ss: str, frac: Optional[str]) -> int:
    ms = int((frac or "0").ljust(3, "0")[:3])
    return (int(mm) * 60 + int(ss)) * 1000 + ms


def parse_lrc(text: str) -> list[dict[str, Any]]:
    """Standart ([mm:ss.xx]) ve Enhanced (<mm:ss.xx> kelime) LRC. Satir: {t, text, words|None}."""
    lines: list[dict[str, Any]] = []
    for raw in (text or "").splitlines():
        raw = raw.strip()
        stamps: list[int] = []
        pos = 0
        while True:
            m = _TS.match(raw, pos)
            if not m:
                break
            stamps.append(_to_ms(m.group(1), m.group(2), m.group(3)))
            pos = m.end()
        if not stamps:
            continue
        body = raw[pos:]
        words: Optional[list[dict[str, Any]]] = None
        if _WORD_TS.search(body):
            words = []
            cursor = 0
            current_t = stamps[0]
            for m in _WORD_TS.finditer(body):
                chunk = body[cursor:m.start()]
                if chunk.strip():
                    words.append({"t": current_t, "text": chunk})
                current_t = _to_ms(m.group(1), m.group(2), m.group(3))
                cursor = m.end()
            tail = body[cursor:]
            if tail.strip():
                words.append({"t": current_t, "text": tail})
            clean = "".join(w["text"] for w in words).strip()
            if not words:
                words = None
        else:
            clean = body.strip()
        for t in stamps:
            if words:
                shift = t - stamps[0]
                entry_words = [{"t": w["t"] + shift, "text": w["text"]} for w in words]
            else:
                entry_words = None
            lines.append({"t": t, "text": clean, "words": entry_words})
    lines.sort(key=lambda x: x["t"])
    return lines


def plain_to_lines(text: str) -> list[dict[str, Any]]:
    return [{"t": 0, "text": ln.strip(), "words": None} for ln in (text or "").splitlines()]


def record_to_result(rec: dict[str, Any]) -> Optional[dict[str, Any]]:
    """lrclib kaydi -> UnifiedLyricsModel -> UI bicimi {kind, lines, plain, syncType}; icerik yoksa None."""
    model = lrclib_record(rec, {})
    if model is None:
        return None
    out = model.to_legacy()
    if rec.get("id") is not None:
        out["rid"] = "lrclib:" + str(rec.get("id"))
    return out


_LRC_STAMP = re.compile(r"\[[^\]]*\]|<[^>]*>")


def lyric_fingerprint(rec: dict[str, Any]) -> str:
    """Zaman damgasiz, normalize ilk ~700 karakter (surum karsilastirmasi icin)."""
    txt = rec.get("syncedLyrics") or rec.get("plainLyrics") or ""
    return _norm(_LRC_STAMP.sub(" ", txt))[:700]


def consensus_pick(records: list[dict[str, Any]], title: str, artist: str, duration: float,
                   rejected: set[str], threshold: float = 0.62) -> Optional[dict[str, Any]]:
    """Ayni sarkinin birden cok kullanici yuklemesi arasinda COGUNLUK OYU:
    baslik/sanatci/sure eslesen adaylardan, metni digerlerine en cok benzeyen (aykiri/yanlis olmayan) secilir.
    Sure biliniyorsa 4 sn'den fazla sapan adaylar elenir."""
    seen: set = set()
    cands: list[tuple[dict[str, Any], float, str]] = []
    for rec in records:
        if not isinstance(rec, dict):
            continue
        rid = "lrclib:" + str(rec.get("id"))
        if rid in seen or rid in rejected:
            continue
        seen.add(rid)
        if record_to_result(rec) is None:
            continue
        sc = score_candidate(rec, title, artist, duration)
        if sc < threshold:
            continue
        rd = float(rec.get("duration") or 0)
        if duration and rd and abs(rd - duration) > 4:
            continue
        cands.append((rec, sc, lyric_fingerprint(rec)))
    if not cands:
        return None
    if len(cands) == 1:
        return cands[0][0]
    best, best_v = None, -1.0
    for i, (rec, sc, fp) in enumerate(cands):
        sims = [SequenceMatcher(None, fp, o[2]).ratio() for j, o in enumerate(cands) if j != i and fp and o[2]]
        agree = sum(sims) / len(sims) if sims else 0.0
        v = sc + 0.6 * agree + (0.05 if rec.get("syncedLyrics") else 0.0)
        if v > best_v:
            best, best_v = rec, v
    return best


# ------------------------------------------------------------------ Skorlama
def score_candidate(rec: dict[str, Any], title: str, artist: str, duration: float) -> float:
    t_ratio = SequenceMatcher(None, _norm(sanitize_title(rec.get("trackName") or "")), _norm(sanitize_title(title))).ratio()
    a_ratio = SequenceMatcher(None, _norm(sanitize_artist(rec.get("artistName") or "")), _norm(sanitize_artist(artist))).ratio()
    score = 0.55 * t_ratio + 0.30 * a_ratio
    rec_dur = rec.get("duration")
    if duration and rec_dur:
        diff = abs(float(rec_dur) - duration)
        if diff <= 2:
            score += 0.15
        elif diff <= 5:
            score += 0.09
        elif diff <= 10:
            score += 0.03
        elif diff > 25:
            score -= 0.15
    if rec.get("syncedLyrics"):
        score += 0.05
    return score


def best_match(records: list[dict[str, Any]], title: str, artist: str, duration: float, threshold: float = 0.62) -> Optional[dict[str, Any]]:
    best: Optional[dict[str, Any]] = None
    best_score = threshold
    for rec in records:
        if not isinstance(rec, dict):
            continue
        sc = score_candidate(rec, title, artist, duration)
        if sc > best_score and record_to_result(rec) is not None:
            best, best_score = rec, sc
    return best


# ------------------------------------------------------------------ SQLite
class LyricsCache:
    def __init__(self, path: Path) -> None:
        self._lock = threading.Lock()
        self._mem: dict[str, tuple[str, int, int]] = {}
        self._offsets: dict[str, int] = {}
        self._mem_rejects: dict[str, set[str]] = {}
        self._db: Optional[sqlite3.Connection] = None
        try:
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            db = sqlite3.connect(str(path), check_same_thread=False, timeout=5)
        except (sqlite3.Error, OSError):
            log.exception("SQLite acilamadi, bellek ici onbellek kullaniliyor")
            db = sqlite3.connect(":memory:", check_same_thread=False)
        try:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("PRAGMA synchronous=NORMAL")
            db.execute("CREATE TABLE IF NOT EXISTS lyrics(key TEXT PRIMARY KEY, payload TEXT NOT NULL, found INTEGER NOT NULL, ts INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS offsets(key TEXT PRIMARY KEY, offset_ms INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS rejects(key TEXT NOT NULL, rid TEXT NOT NULL, PRIMARY KEY(key, rid))")
            db.commit()
            self._db = db
        except sqlite3.Error:
            log.exception("SQLite semasi olusturulamadi")
            self._db = None

    def get(self, key: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row: Optional[tuple[str, int, int]] = None
            if self._db is not None:
                try:
                    row = self._db.execute("SELECT payload, found, ts FROM lyrics WHERE key=?", (key,)).fetchone()
                except sqlite3.Error:
                    log.exception("onbellek okunamadi")
            if row is None:
                row = self._mem.get(key)
        if row is None:
            return None
        payload, found, ts = row
        if not found and time.time() - ts > NEGATIVE_TTL:
            return None
        try:
            return json.loads(payload)
        except ValueError:
            return None

    def put(self, key: str, result: dict[str, Any], found: bool) -> None:
        payload = json.dumps(result, ensure_ascii=False)
        now = int(time.time())
        with self._lock:
            self._mem[key] = (payload, 1 if found else 0, now)
            if self._db is not None:
                try:
                    self._db.execute("INSERT OR REPLACE INTO lyrics(key,payload,found,ts) VALUES(?,?,?,?)", (key, payload, 1 if found else 0, now))
                    self._db.commit()
                except sqlite3.Error:
                    log.exception("onbellek yazilamadi")

    def rejects(self, key: str) -> set[str]:
        with self._lock:
            if self._db is None:
                return set(self._mem_rejects.get(key, set()))
            try:
                return {r[0] for r in self._db.execute("SELECT rid FROM rejects WHERE key=?", (key,)).fetchall()}
            except sqlite3.Error:
                return set()

    def reject(self, key: str, rid: str) -> None:
        """Bu surumu "yanlis" isaretle ve onbellegi temizle (bir sonraki arama baska surum secer)."""
        with self._lock:
            self._mem.pop(key, None)
            self._mem_rejects.setdefault(key, set()).add(rid)
            if self._db is not None:
                try:
                    self._db.execute("INSERT OR IGNORE INTO rejects(key,rid) VALUES(?,?)", (key, rid))
                    self._db.execute("DELETE FROM lyrics WHERE key=?", (key,))
                    self._db.commit()
                except sqlite3.Error:
                    log.exception("red kaydi yazilamadi")

    def get_offset(self, key: str) -> int:
        with self._lock:
            if key in self._offsets:
                return self._offsets[key]
            value = 0
            if self._db is not None:
                try:
                    row = self._db.execute("SELECT offset_ms FROM offsets WHERE key=?", (key,)).fetchone()
                    value = int(row[0]) if row else 0
                except sqlite3.Error:
                    log.exception("ofset okunamadi")
            self._offsets[key] = value
            return value

    def set_offset(self, key: str, offset_ms: int) -> int:
        offset_ms = max(-OFFSET_LIMIT, min(OFFSET_LIMIT, int(offset_ms)))
        with self._lock:
            self._offsets[key] = offset_ms
            if self._db is not None:
                try:
                    if offset_ms == 0:
                        self._db.execute("DELETE FROM offsets WHERE key=?", (key,))
                    else:
                        self._db.execute("INSERT OR REPLACE INTO offsets(key,offset_ms) VALUES(?,?)", (key, offset_ms))
                    self._db.commit()
                except sqlite3.Error:
                    log.exception("ofset yazilamadi")
        return offset_ms

    def close(self) -> None:
        with self._lock:
            if self._db is not None:
                try:
                    self._db.close()
                except sqlite3.Error:
                    log.debug("db kapatilamadi")
                self._db = None


# ------------------------------------------------------------------ Motor
class LyricsEngine:
    """Kendi asyncio dongusunde (worker thread) calisir; GUI thread'i bloklamaz."""

    def __init__(self, emit: Callable[[str, dict[str, Any]], None], cache_path: Path) -> None:
        self._emit = emit
        self.cache = LyricsCache(cache_path)
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._thread: Optional[threading.Thread] = None
        self._ready = threading.Event()
        self._task: Optional[asyncio.Task[None]] = None
        self._http: Optional[aiohttp.ClientSession] = None
        self._better = BetterLyricsProvider()
        self.better_enabled = True

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="lunewin-lyrics", daemon=True)
        self._thread.start()
        self._ready.wait(5)

    def _run(self) -> None:
        loop = asyncio.new_event_loop()
        self._loop = loop
        asyncio.set_event_loop(loop)
        self._ready.set()
        try:
            loop.run_forever()
        finally:
            try:
                if self._http is not None and not self._http.closed:
                    loop.run_until_complete(self._http.close())
            except Exception:
                log.debug("http oturumu kapatilamadi")
            loop.close()

    def stop(self) -> None:
        loop = self._loop
        if loop is not None and loop.is_running():
            loop.call_soon_threadsafe(loop.stop)
        if self._thread is not None:
            self._thread.join(2)
        self.cache.close()

    # ---- GUI/diger thread'lerden cagrilir
    def request(self, title: str, artist: str, album: str, duration: float) -> None:
        loop = self._loop
        if loop is None:
            return
        loop.call_soon_threadsafe(self._schedule, title, artist, album, float(duration or 0))

    def reject_current(self, key: str, rid: str, title: str, artist: str, album: str, duration: float) -> None:
        """Kullanici "yanlis soz" dedi: surumu reddet, onbellegi sil, yeniden ara (bir sonraki en iyi surum)."""
        loop = self._loop
        if loop is None:
            return
        def go() -> None:
            self.cache.reject(key, rid or "unknown")
            self._schedule(title, artist, album, float(duration or 0))
        loop.call_soon_threadsafe(go)

    def set_offset(self, key: str, offset_ms: int) -> None:
        loop = self._loop
        if loop is None:
            self.cache.set_offset(key, offset_ms)
            return
        loop.call_soon_threadsafe(lambda: loop.run_in_executor(None, self.cache.set_offset, key, offset_ms))

    # ---- worker icinde
    def _schedule(self, title: str, artist: str, album: str, duration: float) -> None:
        if self._task is not None and not self._task.done():
            self._task.cancel()
        self._task = asyncio.ensure_future(self._resolve(title, artist, album, duration))

    async def _session(self) -> aiohttp.ClientSession:
        if self._http is None or self._http.closed:
            self._http = aiohttp.ClientSession(
                headers={"User-Agent": USER_AGENT},
                timeout=aiohttp.ClientTimeout(total=8, connect=4),
            )
        return self._http

    async def _fetch(self, path: str, params: dict[str, Any]) -> tuple[int, Any]:
        http = await self._session()
        clean = {k: v for k, v in params.items() if v not in (None, "", 0)}
        return await get_with_backoff(http, f"{API}/{path}", clean)

    async def _resolve(self, title: str, artist: str, album: str, duration: float) -> None:
        key = song_key(title, artist)
        loop = asyncio.get_running_loop()
        offset = await loop.run_in_executor(None, self.cache.get_offset, key)
        base = {"key": key, "offset": offset}
        try:
            cached = await loop.run_in_executor(None, self.cache.get, key)
            if cached is not None:
                self._emit("lyrics", {**base, **cached, "source": "cache"})
                return
            self._emit("lyrics_loading", {"key": key})
            # (2) Better Lyrics: kelime/hece zamanlamali TTML (yalnizca acikken; hatada sessizce gec)
            rejected = await loop.run_in_executor(None, self.cache.rejects, key)
            if self.better_enabled and "betterlyrics" not in rejected:
                try:
                    q = {"title": sanitize_title(title) or title, "artist": sanitize_artist(artist) or artist, "album": album, "duration": duration}
                    model = await asyncio.wait_for(self._better.fetch(await self._session(), q), timeout=6)
                    if model is not None and model.lines:
                        res = model.to_legacy()
                        res["rid"] = "betterlyrics"
                        await loop.run_in_executor(None, self.cache.put, key, res, True)
                        self._emit("lyrics", {**base, **res, "source": "betterlyrics"})
                        return
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    log.info("betterlyrics atlandi: %s", exc)
            # (3) LRCLIB: 3 asamali arama
            result, offline = await self._search(title, artist, album, duration, rejected)
            if result is not None:
                await loop.run_in_executor(None, self.cache.put, key, result, True)
                self._emit("lyrics", {**base, **result, "source": "lrclib"})
                return
            none = {"kind": "none", "lines": [], "plain": ""}
            if not offline:
                await loop.run_in_executor(None, self.cache.put, key, none, False)
            self._emit("lyrics", {**base, **none, "source": "offline" if offline else "lrclib"})
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("soz aramasi basarisiz")
            self._emit("lyrics", {**base, "kind": "none", "lines": [], "plain": "", "source": "error"})

    async def _search(self, title: str, artist: str, album: str, duration: float,
                      rejected: Optional[set[str]] = None) -> tuple[Optional[dict[str, Any]], bool]:
        """LRCLIB: /get (ham + temiz) ve /search adaylarini TOPLA, sonra cogunluk oyu ile en guvenilir surumu sec.
        Ayni sarkinin bircok kullanici yuklemesi var; bazilari yanlis/kayik -> aykirilar elenir.
        Donus: (sonuc, tum_ag_istekleri_basarisiz_mi)."""
        rejected = rejected or set()
        dur = int(round(duration)) if duration else 0
        clean_title = sanitize_title(title) or title
        clean_artist = sanitize_artist(artist) or artist
        attempts = 0
        failures = 0

        async def attempt(path: str, params: dict[str, Any]) -> Any:
            nonlocal attempts, failures
            attempts += 1
            try:
                status, data = await self._fetch(path, params)
            except (aiohttp.ClientError, asyncio.TimeoutError, OSError):
                failures += 1
                return None
            return data if status == 200 else None

        pool: list[dict[str, Any]] = []
        rec = await attempt("get", {"track_name": title, "artist_name": artist, "album_name": album, "duration": dur})
        if isinstance(rec, dict):
            pool.append(rec)
        if clean_title != title or clean_artist != artist:
            rec = await attempt("get", {"track_name": clean_title, "artist_name": clean_artist, "duration": dur})
            if isinstance(rec, dict):
                pool.append(rec)
        for params in ({"track_name": clean_title, "artist_name": clean_artist}, {"q": f"{clean_title} {clean_artist}".strip()}):
            data = await attempt("search", params)
            if isinstance(data, list):
                pool.extend(r for r in data if isinstance(r, dict))
        if not pool:
            data = await attempt("search", {"q": clean_title})
            if isinstance(data, list):
                pool.extend(r for r in data if isinstance(r, dict))
        match = consensus_pick(pool, clean_title, clean_artist, float(dur), rejected)
        if match is not None:
            log.info("soz secildi: lrclib %s (%s - %s, %ss) / %d aday", match.get("id"), match.get("artistName"),
                     match.get("trackName"), match.get("duration"), len(pool))
            return record_to_result(match), False
        return None, attempts > 0 and failures == attempts
