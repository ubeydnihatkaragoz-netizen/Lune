"""Coklu kaynakli soz zinciri: (1) SQLite onbellek [LyricsEngine] -> (2) Better Lyrics -> (3) LRCLIB.

- Her saglayici izole: 5 sn zaman asimi, tum hatalar yutulur, zincir bir sonrakine gecer.
- Better Lyrics: anahtarsiz cagrilir (yalnizca onbellekteki parcalar doner; 401/403/404/503 sessizce atlanir).
  Gizli API anahtari kodda tutulmaz; kullanici isterse LUNEWIN_BETTERLYRICS_KEY ortam degiskeniyle verir.
- LastWaveLyricsAPI: herkese acik, dogrulanabilir bir uc nokta bulunamadigi icin zincire eklenmedi.
- LRCLIB: 429 icin Retry-After + ustel geri cekilme.
"""
from __future__ import annotations

import asyncio
import logging
import os
from typing import Any, Optional

import aiohttp

from core.lyrics_model import UnifiedLyrics, parse_lrc, parse_plain, parse_ttml

log = logging.getLogger("lunewin.lyrics.providers")

TIMEOUT = aiohttp.ClientTimeout(total=5, connect=3)
USER_AGENT = "LuneWin/4.0 (+https://github.com/lunewin)"


class ProviderMiss(Exception):
    """Saglayici sonuc vermedi (bulunamadi / yetki / limit): zincir devam eder."""


class Provider:
    name = "base"

    async def fetch(self, http: aiohttp.ClientSession, q: dict[str, Any]) -> Optional[UnifiedLyrics]:
        raise NotImplementedError


class BetterLyricsProvider(Provider):
    name = "betterlyrics"
    URL = "https://api.betterlyrics.org/getLyrics"

    async def fetch(self, http: aiohttp.ClientSession, q: dict[str, Any]) -> Optional[UnifiedLyrics]:
        params = {"s": q["title"], "a": q["artist"], "al": q.get("album") or "", "d": str(int(round(q.get("duration") or 0)))}
        headers = {"User-Agent": USER_AGENT}
        key = os.environ.get("LUNEWIN_BETTERLYRICS_KEY", "").strip()
        if key:
            headers["X-API-Key"] = key
        async with http.get(self.URL, params=params, headers=headers, timeout=TIMEOUT) as resp:
            if resp.status != 200:
                raise ProviderMiss(f"http {resp.status}")
            data = await resp.json(content_type=None)
        ttml = data.get("ttml") if isinstance(data, dict) else None
        if not ttml:
            raise ProviderMiss("ttml yok")
        track = {"title": q["title"], "artist": q["artist"], "album": q.get("album"), "durationMs": int((q.get("duration") or 0) * 1000)}
        model = parse_ttml(ttml, self.name, track)
        if model is None or not model.lines:
            raise ProviderMiss("ttml bos")
        return model


async def get_with_backoff(http: aiohttp.ClientSession, url: str, params: dict[str, Any], tries: int = 3) -> tuple[int, Any]:
    """429/503: Retry-After (yoksa 0.6s, 1.2s, 2.4s ...) bekleyip tekrar dener."""
    delay = 0.6
    for attempt in range(tries):
        async with http.get(url, params=params, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT) as resp:
            if resp.status in (429, 503) and attempt < tries - 1:
                ra = resp.headers.get("Retry-After", "")
                wait = float(ra) if ra.replace(".", "", 1).isdigit() else delay
                await asyncio.sleep(min(wait, 8.0))
                delay *= 2
                continue
            if resp.status == 200:
                return 200, await resp.json(content_type=None)
            return resp.status, None
    return 429, None


def lrclib_record(rec: dict[str, Any], q: dict[str, Any]) -> Optional[UnifiedLyrics]:
    track = {"title": q.get("title"), "artist": q.get("artist"), "album": q.get("album"),
             "durationMs": int((q.get("duration") or rec.get("duration") or 0) * 1000)}
    if rec.get("instrumental"):
        return UnifiedLyrics("lrclib", "plain", [], track, instrumental=True)
    synced = rec.get("syncedLyrics")
    if synced:
        m = parse_lrc(synced, "lrclib", track)
        if m is not None and m.lines:
            return m
    plain = rec.get("plainLyrics")
    if plain and plain.strip():
        return parse_plain(plain, "lrclib", track)
    return None


async def run_chain(providers: list[Provider], http: aiohttp.ClientSession, q: dict[str, Any]) -> tuple[Optional[UnifiedLyrics], list[str]]:
    """Saglayicilari sirayla dener. Donus: (model, denenen-ama-basarisiz isimler)."""
    misses: list[str] = []
    for p in providers:
        try:
            model = await asyncio.wait_for(p.fetch(http, q), timeout=12)
            if model is not None:
                return model, misses
        except asyncio.CancelledError:
            raise
        except ProviderMiss as exc:
            log.info("%s: %s", p.name, exc)
        except Exception as exc:  # ag / ayristirma / zaman asimi: zincir kesilmez
            log.info("%s basarisiz: %s", p.name, exc)
        misses.append(p.name)
    return None, misses
