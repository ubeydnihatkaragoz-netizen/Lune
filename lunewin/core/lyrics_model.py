"""UnifiedLyricsModel: tum soz kaynaklari icin ortak sema + TTML / Enhanced LRC / LRC / Plain ayristiricilar.

Sema (tum zamanlar ms):
    {track:{title,artist,album,durationMs}, source, syncType: richsync|wordsync|linesync|plain,
     lines:[{startMs,endMs,text,estimated, words:[{startMs,endMs,text,estimated, syllables:[{startMs,endMs,text}]}]}]}

UI ile geriye uyum icin to_legacy() eski {kind, lines:[{t,text,words:[{t,text}]}]} bicimini uretir.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import asdict, dataclass, field
from typing import Any, Optional

SYNC_TYPES = ("richsync", "wordsync", "linesync", "plain")
MAX_LINE_MS = 6500


@dataclass
class Syllable:
    startMs: int
    endMs: int
    text: str


@dataclass
class Word:
    startMs: int
    endMs: int
    text: str
    estimated: bool = False
    syllables: list[Syllable] = field(default_factory=list)


@dataclass
class Line:
    startMs: int
    endMs: int
    text: str
    words: list[Word] = field(default_factory=list)
    estimated: bool = False


@dataclass
class UnifiedLyrics:
    source: str
    syncType: str
    lines: list[Line]
    track: dict[str, Any] = field(default_factory=dict)
    instrumental: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    # ---- eski UI bicimi (karaoke_engine.js bunu bekliyor)
    def to_legacy(self) -> dict[str, Any]:
        if self.instrumental:
            return {"kind": "instrumental", "lines": [], "plain": "", "syncType": "plain", "source": self.source}
        if self.syncType == "plain":
            text = "\n".join(ln.text for ln in self.lines)
            return {"kind": "plain", "lines": [{"t": 0, "text": ln.text, "words": None} for ln in self.lines],
                    "plain": text, "syncType": "plain", "source": self.source}
        out = []
        for ln in self.lines:
            words = None
            if self.syncType in ("richsync", "wordsync") and ln.words:
                words = []
                for i, w in enumerate(ln.words):
                    nxt = ln.words[i + 1] if i + 1 < len(ln.words) else None
                    joined = nxt is not None and getattr(nxt, "_joined", False)
                    words.append({"t": w.startMs, "e": w.endMs, "text": w.text + ("" if joined else " ")})
            out.append({"t": ln.startMs, "e": ln.endMs, "text": ln.text, "words": words})
        kind = "enhanced" if self.syncType in ("richsync", "wordsync") else "synced"
        return {"kind": kind, "lines": out, "plain": "", "syncType": self.syncType, "source": self.source}


# ------------------------------------------------------------------ zaman yardimcilari
_CLOCK = re.compile(r"^(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)$")


def parse_time(value: Optional[str]) -> Optional[int]:
    """TTML zaman ifadesi -> ms. '12.5s', '1:02.300', '00:01:02.3', '450ms' desteklenir."""
    if not value:
        return None
    v = value.strip()
    try:
        if v.endswith("ms"):
            return int(round(float(v[:-2])))
        if v.endswith("s") and not v.endswith("ms"):
            return int(round(float(v[:-1]) * 1000))
        m = _CLOCK.match(v)
        if not m:
            return None
        a, b, c = m.groups()
        if a is not None and b is not None:
            return int(round((int(a) * 3600 + int(b) * 60 + float(c)) * 1000))
        if a is not None:
            return int(round((int(a) * 60 + float(c)) * 1000))
        return int(round(float(c) * 1000))
    except ValueError:
        return None


def _fill_line_ends(lines: list[Line], duration_ms: int = 0) -> None:
    for i, ln in enumerate(lines):
        if ln.endMs <= ln.startMs:
            nxt = lines[i + 1].startMs if i + 1 < len(lines) else (duration_ms or ln.startMs + 4200)
            ln.endMs = min(nxt, ln.startMs + MAX_LINE_MS) if nxt > ln.startMs else ln.startMs + 3000


# ------------------------------------------------------------------ TTML
def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _role(el: ET.Element) -> str:
    for k, v in el.attrib.items():
        if _local(k) == "role":
            return v
    return ""


def parse_ttml(doc: str, source: str = "ttml", track: Optional[dict[str, Any]] = None) -> Optional[UnifiedLyrics]:
    """Apple/Better Lyrics TTML. <p> satir, <span begin end> kelime veya hece.
    Bosluk olmadan bitisik span'ler ayni kelimenin heceleridir. Arka vokal (x-bg) atlanir."""
    if not doc or "<tt" not in doc:
        return None
    try:
        root = ET.fromstring(doc.encode("utf-8") if isinstance(doc, str) else doc)
    except ET.ParseError:
        return None
    timing = ""
    for k, v in root.attrib.items():
        if _local(k) == "timing":
            timing = v
    lines: list[Line] = []
    any_words = False
    syllabic = False
    for p in root.iter():
        if _local(p.tag) != "p":
            continue
        p_begin = parse_time(p.get("begin"))
        p_end = parse_time(p.get("end"))
        words: list[Word] = []
        text_parts: list[str] = []
        pending_space = True

        def add_piece(txt: str, b: Optional[int], e: Optional[int]) -> None:
            nonlocal pending_space, syllabic
            if not txt:
                return
            if b is None:
                text_parts.append(txt)
                pending_space = pending_space or txt[-1:].isspace()
                return
            lead_space = txt[:1].isspace()
            core = txt.strip()
            if not core:
                pending_space = True
                return
            e = e if e is not None and e > b else b + 250
            if words and not pending_space and not lead_space:
                w = words[-1]
                if not w.syllables:
                    w.syllables.append(Syllable(w.startMs, w.endMs, w.text))
                w.syllables.append(Syllable(b, e, core))
                w.text += core
                w.endMs = max(w.endMs, e)
                syllabic = True
                text_parts.append(core)
            else:
                if text_parts and not text_parts[-1].endswith(" "):
                    text_parts.append(" ")
                words.append(Word(b, e, core))
                text_parts.append(core)
            pending_space = txt[-1:].isspace()

        if p.text:
            add_piece(p.text, None, None)
        for span in p:
            if _local(span.tag) != "span":
                continue
            if _role(span) in ("x-bg", "x-translation", "x-roman"):
                if span.tail:
                    add_piece(span.tail, None, None)
                continue
            inner = list(span)
            if inner:  # ic ice span (ornegin bg grubu) - icindekileri kelime say
                for sub in inner:
                    if _local(sub.tag) == "span" and _role(sub) not in ("x-bg", "x-translation", "x-roman"):
                        add_piece("".join(sub.itertext()), parse_time(sub.get("begin")), parse_time(sub.get("end")))
                    if sub.tail:
                        add_piece(sub.tail, None, None)
            else:
                add_piece(span.text or "", parse_time(span.get("begin")), parse_time(span.get("end")))
            if span.tail:
                add_piece(span.tail, None, None)
        text = re.sub(r"\s+", " ", "".join(text_parts)).strip()
        if not text:
            continue
        if words:
            any_words = True
            start = p_begin if p_begin is not None else words[0].startMs
            end = p_end if p_end is not None else words[-1].endMs
        else:
            if p_begin is None:
                continue
            start, end = p_begin, (p_end or 0)
        lines.append(Line(start, end, text, words))
    if not lines:
        return None
    lines.sort(key=lambda ln: ln.startMs)
    _fill_line_ends(lines, int((track or {}).get("durationMs") or 0))
    if timing == "Word" or any_words:
        sync = "richsync" if syllabic else "wordsync"
    else:
        sync = "linesync"
    return UnifiedLyrics(source=source, syncType=sync, lines=lines, track=track or {})


# ------------------------------------------------------------------ LRC
_TS = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")
_WORD_TS = re.compile(r"<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>")


def _ms(mm: str, ss: str, frac: Optional[str]) -> int:
    return (int(mm) * 60 + int(ss)) * 1000 + int((frac or "0").ljust(3, "0")[:3])


def parse_lrc(text: str, source: str = "lrc", track: Optional[dict[str, Any]] = None) -> Optional[UnifiedLyrics]:
    lines: list[Line] = []
    enhanced = False
    for raw in (text or "").splitlines():
        raw = raw.strip()
        stamps: list[int] = []
        pos = 0
        while (m := _TS.match(raw, pos)) is not None:
            stamps.append(_ms(*m.groups()))
            pos = m.end()
        if not stamps:
            continue
        body = raw[pos:]
        pieces: list[tuple[int, str]] = []
        if _WORD_TS.search(body):
            cursor, cur_t = 0, stamps[0]
            for m in _WORD_TS.finditer(body):
                chunk = body[cursor:m.start()]
                if chunk.strip():
                    pieces.append((cur_t, chunk))
                cur_t = _ms(*m.groups())
                cursor = m.end()
            if body[cursor:].strip():
                pieces.append((cur_t, body[cursor:]))
        clean = ("".join(p[1] for p in pieces) if pieces else body).strip()
        clean = re.sub(r"\s+", " ", clean)
        for t in stamps:
            words: list[Word] = []
            if pieces:
                enhanced = True
                shift = t - stamps[0]
                joined_next = False
                for i, (wt, chunk) in enumerate(pieces):
                    core = chunk.strip()
                    if not core:
                        continue
                    nt = pieces[i + 1][0] + shift if i + 1 < len(pieces) else wt + shift + 450
                    if words and joined_next:  # bosluksuz devam = hece
                        w = words[-1]
                        if not w.syllables:
                            w.syllables.append(Syllable(w.startMs, w.endMs, w.text))
                        w.syllables.append(Syllable(wt + shift, nt, core))
                        w.text += core
                        w.endMs = nt
                    else:
                        words.append(Word(wt + shift, max(nt, wt + shift + 120), core))
                    joined_next = not chunk[-1:].isspace() and i + 1 < len(pieces) and not pieces[i + 1][1][:1].isspace()
            lines.append(Line(t, 0, clean, words))
    if not lines:
        return None
    lines.sort(key=lambda ln: ln.startMs)
    _fill_line_ends(lines, int((track or {}).get("durationMs") or 0))
    syllabic = any(w.syllables for ln in lines for w in ln.words)
    sync = ("richsync" if syllabic else "wordsync") if enhanced else "linesync"
    return UnifiedLyrics(source=source, syncType=sync, lines=lines, track=track or {})


def parse_plain(text: str, source: str = "plain", track: Optional[dict[str, Any]] = None) -> Optional[UnifiedLyrics]:
    rows = [r.strip() for r in (text or "").splitlines()]
    if not any(rows):
        return None
    return UnifiedLyrics(source=source, syncType="plain",
                         lines=[Line(0, 0, r, estimated=True) for r in rows], track=track or {})


def parse_any(payload: str, source: str, track: Optional[dict[str, Any]] = None) -> Optional[UnifiedLyrics]:
    """Icerige gore bicim sec: TTML > LRC > plain."""
    if not payload:
        return None
    s = payload.lstrip()
    if s.startswith("<") and "<tt" in s[:400]:
        return parse_ttml(payload, source, track)
    if _TS.search(s[:2000]):
        return parse_lrc(payload, source, track)
    return parse_plain(payload, source, track)
