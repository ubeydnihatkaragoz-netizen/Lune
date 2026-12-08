"""Drift-corrected PlaybackClock.

P(t) = P0 + r * (t - t0)  (t: monotonic perf_counter)
Gozlenen konum (SMTC position + LastUpdatedTime ile ileri tasinmis) ile tahmin arasindaki hata:
    < 20 ms   : dokunma
    20-50 ms  : yumusak lerp (0.15)
    50-150 ms : hizli lerp (0.50)
    > 150 ms  : seek kabul et, aninda yeniden sabitle
"""
from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Optional

DEAD_MS = 20.0
SOFT_MS = 50.0
FAST_MS = 150.0
SOFT_LERP = 0.15
FAST_LERP = 0.50


@dataclass
class Correction:
    action: str          # "none" | "soft" | "fast" | "seek"
    error_ms: float
    lerp: float


class PlaybackClock:
    def __init__(self) -> None:
        self.base = 0.0          # saniye
        self.t0 = time.perf_counter()
        self.playing = False
        self.rate = 1.0

    # ---- okuma
    def now(self, at: Optional[float] = None) -> float:
        if not self.playing:
            return self.base
        t = time.perf_counter() if at is None else at
        return self.base + (t - self.t0) * self.rate

    # ---- sert sabitleme (parca degisimi, durum/rate degisimi, seek)
    def reset(self, position: float, playing: bool, rate: float = 1.0) -> None:
        self.base = max(0.0, float(position))
        self.t0 = time.perf_counter()
        self.playing = bool(playing)
        self.rate = rate if rate and rate > 0 else 1.0

    # ---- yumusak duzeltme
    def correct(self, observed: float) -> Correction:
        """Gozlenen konuma gore saati duzelt; uygulanan eylemi dondur."""
        now = time.perf_counter()
        predicted = self.now(now)
        err_ms = (observed - predicted) * 1000.0
        a = abs(err_ms)
        if a < DEAD_MS:
            return Correction("none", err_ms, 0.0)
        if a > FAST_MS:
            self.base, self.t0 = max(0.0, observed), now
            return Correction("seek", err_ms, 1.0)
        k = SOFT_LERP if a < SOFT_MS else FAST_LERP
        self.base, self.t0 = max(0.0, predicted + (observed - predicted) * k), now
        return Correction("soft" if k == SOFT_LERP else "fast", err_ms, k)
