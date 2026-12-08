"""Sarki arama + dogrudan calma (Baglantilar).
- spotify : bagli hesap (PKCE) -> Spotify katalogu + PUT /me/player/play (Premium) | bagli degilse iTunes + spotify:search
- ytmusic : ytmusicapi (girissiz arama) -> music.youtube.com/watch?v=ID tarayicida acilir ve calar
- apple   : iTunes Search API (anahtarsiz) -> Apple Music baglantisi acilir (Windows'ta otomatik calma garanti degil)
Tum ag islemleri arka plan thread'inde."""
from __future__ import annotations

import base64
import json
import logging
import time
import os
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Optional

log = logging.getLogger("lunewin.search")
UA = "LuneWin/4.0 (+https://github.com/lunewin)"
TIMEOUT = 6


def _get_json(url: str) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def search_tracks(q: str, country: str = "TR", limit: int = 14) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({"term": q, "media": "music", "entity": "song", "limit": limit, "country": country})
    data = _get_json("https://itunes.apple.com/search?" + params)
    out = []
    for r in data.get("results", []):
        if r.get("kind") != "song":
            continue
        art = (r.get("artworkUrl100") or "").replace("100x100bb", "300x300bb")
        out.append({
            "id": r.get("trackId"), "title": r.get("trackName", ""), "artist": r.get("artistName", ""),
            "album": r.get("collectionName", ""), "art": art, "duration": round((r.get("trackTimeMillis") or 0) / 1000),
            "url": r.get("trackViewUrl", ""), "explicit": r.get("trackExplicitness") == "explicit",
        })
    return out


class SpotifyApi:
    """Kullanicinin KENDI Spotify Developer uygulamasi (Client Credentials): yalnizca katalog aramasi.
    Kodda anahtar yok; config.json'daki spotify_client_id / spotify_client_secret kullanilir."""
    def __init__(self) -> None:
        self.cid = ""; self.secret = ""; self._tok = ""; self._exp = 0.0

    def configure(self, cid: str, secret: str) -> None:
        if (cid, secret) != (self.cid, self.secret):
            self.cid, self.secret, self._tok, self._exp = cid, secret, "", 0.0

    @property
    def ready(self) -> bool:
        return bool(self.cid and self.secret)

    def _token(self) -> str:
        if self._tok and time.time() < self._exp - 60:
            return self._tok
        basic = base64.b64encode(f"{self.cid}:{self.secret}".encode()).decode()
        req = urllib.request.Request("https://accounts.spotify.com/api/token", data=b"grant_type=client_credentials",
                                     headers={"Authorization": "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA})
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            d = json.loads(r.read())
        self._tok, self._exp = d["access_token"], time.time() + float(d.get("expires_in", 3600))
        return self._tok

    def search(self, q: str, market: str = "TR", limit: int = 14) -> list[dict[str, Any]]:
        params = urllib.parse.urlencode({"q": q, "type": "track", "limit": limit, "market": market})
        req = urllib.request.Request("https://api.spotify.com/v1/search?" + params,
                                     headers={"Authorization": "Bearer " + self._token(), "User-Agent": UA})
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            d = json.loads(r.read())
        out = []
        for t in (d.get("tracks") or {}).get("items", []):
            imgs = (t.get("album") or {}).get("images") or []
            out.append({"id": t.get("id"), "title": t.get("name", ""), "artist": ", ".join(a.get("name", "") for a in t.get("artists", [])),
                        "album": (t.get("album") or {}).get("name", ""), "art": (imgs[1] if len(imgs) > 1 else (imgs[0] if imgs else {})).get("url", ""),
                        "duration": round((t.get("duration_ms") or 0) / 1000), "uri": t.get("uri"), "explicit": bool(t.get("explicit"))})
        return out


def spotify_uri_for(item: dict[str, Any], country: str = "TR") -> Optional[str]:
    """Odesli (song.link) ile Apple Music baglantisini Spotify uygulama URI'sine cevir."""
    url = item.get("url")
    if not url:
        return None
    params = urllib.parse.urlencode({"url": url, "userCountry": country})
    data = _get_json("https://api.song.link/v1-alpha.1/links?" + params)
    sp = (data.get("linksByPlatform") or {}).get("spotify") or {}
    return sp.get("nativeAppUriDesktop") or None


def open_uri(uri: str) -> None:
    if sys.platform == "win32":
        os.startfile(uri)  # type: ignore[attr-defined]  # Spotify masaustu uygulamasi URI'yi karsilar
    else:
        log.info("URI (Windows disi, acilmadi): %s", uri)


def ytmusic_search(q: str, limit: int = 14) -> list[dict[str, Any]]:
    from ytmusicapi import YTMusic  # resmi olmayan istemci; giris gerektirmez
    yt = YTMusic()
    out = []
    for r in yt.search(q, filter="songs", limit=limit)[:limit]:
        vid = r.get("videoId")
        if not vid:
            continue
        th = r.get("thumbnails") or []
        out.append({"id": vid, "title": r.get("title", ""), "artist": ", ".join(a.get("name", "") for a in (r.get("artists") or [])),
                    "album": (r.get("album") or {}).get("name", "") if isinstance(r.get("album"), dict) else "",
                    "art": (th[-1] if th else {}).get("url", ""), "duration": int(r.get("duration_seconds") or 0),
                    "url": f"https://music.youtube.com/watch?v={vid}", "source": "ytmusic"})
    return out


class SearchService:
    def __init__(self, post: Callable[[str, Any], None], auth: Any = None) -> None:
        self._post = post
        self.auth = auth                    # connect_spotify.SpotifyAuth
        self.source = "spotify"
        self._pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="lune-search")
        self._seq = 0
        self.results: list[dict[str, Any]] = []
        self.spotify = SpotifyApi()

    def search(self, q: str) -> None:
        q = (q or "").strip()
        self._seq += 1
        seq = self._seq
        if len(q) < 2:
            self._post("search_results", {"q": q, "seq": seq, "items": [], "error": None})
            return

        def job() -> None:
            items, err = [], None
            src = self.source
            if src == "ytmusic":
                try:
                    items = ytmusic_search(q)
                except ImportError:
                    err = "YouTube Music için 'ytmusicapi' kurulu değil (install.bat'i yeniden çalıştır)"
                except Exception as exc:
                    log.info("YT Music aramasi basarisiz: %s", exc); err = "YouTube Music araması başarısız"
                if seq == self._seq:
                    self.results = items
                    self._post("search_results", {"q": q, "seq": seq, "items": items, "error": err if not items else None, "source": src})
                return
            if src == "spotify" and self.auth is not None and self.auth.connected:
                try:
                    items = self.auth.search(q)
                except Exception as exc:
                    log.info("Spotify (hesap) aramasi basarisiz: %s", exc)
            if not items and src == "spotify" and self.spotify.ready:
                try:
                    items = self.spotify.search(q)        # dogrudan Spotify katalogu: spotify:track URI'leri
                except Exception as exc:
                    log.info("Spotify aramasi basarisiz, iTunes'a geciliyor: %s", exc)
            if not items:
                try:
                    items = search_tracks(q)
                    for it in items:
                        it["source"] = "apple" if src == "apple" else "itunes"
                except Exception as exc:  # ag / ayristirma
                    log.info("arama basarisiz: %s", exc)
                    err = "Arama yapılamadı (internet?)"
            if seq == self._seq:
                self.results = items
                self._post("search_results", {"q": q, "seq": seq, "items": items, "error": err, "source": src})
        self._pool.submit(job)

    def play(self, idx: int) -> None:
        if not (0 <= idx < len(self.results)):
            return
        item = self.results[idx]

        def job() -> None:
            source = item.get("source", "")
            if source == "ytmusic" or source == "apple":
                try:
                    open_uri(item["url"])
                    self._post("search_played", {"how": source, "title": item["title"], "artist": item["artist"]})
                except Exception as exc:
                    log.warning("baglanti acilamadi: %s", exc)
                    self._post("search_played", {"how": "error", "title": item["title"], "artist": item["artist"]})
                return
            if source == "spotify" and item.get("uri") and self.auth is not None and self.auth.connected:
                try:
                    self.auth.play(item["uri"], launch=lambda: open_uri("spotify:"))
                    self._post("search_played", {"how": "direct", "title": item["title"], "artist": item["artist"]})
                    return
                except Exception as exc:
                    reason = getattr(exc, "reason", "")
                    log.info("dogrudan calma basarisiz (%s): %s -> URI ile aciliyor", reason, exc)
            uri = item.get("uri")
            if not uri:
                try:
                    uri = spotify_uri_for(item)
                except Exception as exc:
                    log.info("song.link donusumu basarisiz: %s", exc)
            how = "track"
            if not uri:
                uri = "spotify:search:" + urllib.parse.quote(f"{item['title']} {item['artist']}")
                how = "search"
            log.info("Spotify'da aciliyor (%s): %s - %s -> %s", how, item["artist"], item["title"], uri)
            try:
                open_uri(uri)
                self._post("search_played", {"how": how, "title": item["title"], "artist": item["artist"]})
            except Exception as exc:
                log.warning("URI acilamadi: %s", exc)
                self._post("search_played", {"how": "error", "title": item["title"], "artist": item["artist"]})
        self._pool.submit(job)

    def shutdown(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)
