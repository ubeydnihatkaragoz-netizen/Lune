"""WASAPI Loopback + NumPy FFT: sub_bass / mid / high bantlari + 64 bantli logaritmik spektrum, asimetrik EMA, organik sinus yedegi.

v4.0: SuperFlux onset tespiti (log-magnitude, 3-bin max-filter, uyarlamali esik mu+1.8*sigma, 75 ms refrakter)
ve kick / snare / vocal / ambient zarf izleyicileri. Tum analiz tamponlari onceden ayrilir (kare basina dizi yok);
islem suresi perf_counter_ns ile olculur (stats() -> p50/p95 ms)."""
from __future__ import annotations

import logging
import math
import threading
import time
from typing import Callable, Optional

import numpy as np

log = logging.getLogger("lunewin.audio")

try:  # yalnizca Windows'ta mevcut
    import pyaudiowpatch as pyaudio  # type: ignore[import-not-found]
    PYAUDIO_OK = True
except Exception:  # ImportError veya yerel kutuphane hatasi
    pyaudio = None  # type: ignore[assignment]
    PYAUDIO_OK = False

FFT_SIZE = 2048
RATE_HZ = 60
ATTACK = 0.45
RELEASE = 0.12
BANDS = {"sub": (20.0, 80.0), "mid": (80.0, 250.0), "high": (4000.0, 16000.0)}
RETRY_SECONDS = 4.0
# Cok bantli (dairesel spektrum / dalga) cikis: 20 Hz - 16 kHz, logaritmik 64 bant
SPEC_BANDS = 64
SPEC_LO = 20.0
SPEC_HI = 16000.0
SPEC_ATTACK = 0.58
SPEC_RELEASE = 0.15
SPEC_FLOOR = 0.03                              # duraklatildiginda cubuklarin sondugu minimum
SPEC_KERNEL = np.array([0.15, 0.70, 0.15])     # komsu bantlar arasi uzamsal yumusatma
SILENCE_AFTER = 0.12


# ---- SuperFlux + zarf izleyiciler
FLUX_LAMBDA = 25.0                 # S_log = log(1 + 25|X|)
FLUX_LO, FLUX_HI = 30.0, 12000.0
FLUX_HISTORY = 36                  # ~0.6 s (60 Hz)
FLUX_K = 1.8                       # esik = mu + 1.8 sigma
FLUX_REFRACTORY = 0.075            # s
ENVELOPES = {                      # ad: ([(lo, hi) Hz araliklari], attack s, release s)
    "kick": ([(45.0, 150.0)], 0.010, 0.160),
    "snare": ([(120.0, 250.0), (1000.0, 8000.0)], 0.008, 0.130),
    "vocal": ([(100.0, 5000.0)], 0.025, 0.200),
    "ambient": ([(20.0, 16000.0)], 0.100, 0.450),
}


class SuperFlux:
    """Onceden ayrilmis tamponlarla SuperFlux onset + 4 zarf. process(mag) kare basina ayirma yapmaz (skaler haric)."""

    def __init__(self, bins: int, rate: int, fft_size: int, fps: float = RATE_HZ) -> None:
        self.bins = bins
        hz = rate / fft_size
        # SuperFlux logaritmik filtre bankasi (64 bant) uzerinde calisir: her oktav esit agirlik
        nb = SPEC_BANDS
        self._log = np.zeros(nb, dtype=np.float64)
        self._prev = np.zeros(nb, dtype=np.float64)
        self._maxf = np.zeros(nb, dtype=np.float64)
        self._diff = np.zeros(nb, dtype=np.float64)
        centers = np.geomspace(SPEC_LO, SPEC_HI, nb + 1)
        centers = np.sqrt(centers[:-1] * centers[1:])
        self._fl = int(np.searchsorted(centers, FLUX_LO))
        self._fh = int(np.searchsorted(centers, min(FLUX_HI, rate / 2 - 1)))
        self._hist = np.zeros(FLUX_HISTORY, dtype=np.float64)
        self._hi = 0
        self._filled = 0
        self._last_onset = -1.0
        self._primed = False
        dt = 1.0 / fps
        self._env_slices: list[list[tuple[int, int]]] = []
        self._env_coef = np.zeros((len(ENVELOPES), 2), dtype=np.float64)
        for i, (ranges, att, rel) in enumerate(ENVELOPES.values()):
            sl = []
            for lo, hi in ranges:
                a = max(1, int(lo / hz)); b = min(bins, max(a + 1, int(hi / hz) + 1))
                sl.append((a, b))
            self._env_slices.append(sl)
            self._env_coef[i, 0] = 1.0 - math.exp(-dt / att)
            self._env_coef[i, 1] = 1.0 - math.exp(-dt / rel)
        self._env_raw = np.zeros(len(ENVELOPES), dtype=np.float64)
        self._env_peak = np.full(len(ENVELOPES), 1e-3, dtype=np.float64)
        self.env = np.zeros(len(ENVELOPES), dtype=np.float64)
        self.onset = 0.0
        self.flux = 0.0

    def reset(self) -> None:
        self._prev.fill(0); self._hist.fill(0); self._filled = 0; self._primed = False
        self.env.fill(0); self.onset = 0.0

    def silence(self) -> None:
        """Ses yok: zarflar release ile soner, onset yok."""
        self.onset = 0.0
        self.env -= self.env * self._env_coef[:, 1]

    def process(self, mag: np.ndarray, bands: np.ndarray, now: float) -> None:
        log_, prev, maxf, diff = self._log, self._prev, self._maxf, self._diff
        np.multiply(bands, FLUX_LAMBDA, out=log_)
        np.log1p(log_, out=log_)
        # 3-bin maksimum filtresi (onceki kare, frekans ekseninde) -> vibrato/tremolo bastirma
        np.maximum(prev[:-2], prev[1:-1], out=maxf[1:-1])
        np.maximum(maxf[1:-1], prev[2:], out=maxf[1:-1])
        maxf[0] = max(prev[0], prev[1]); maxf[-1] = max(prev[-2], prev[-1])
        np.subtract(log_, maxf, out=diff)
        np.maximum(diff, 0.0, out=diff)
        flux = float(diff[self._fl:self._fh].sum()) if self._primed else 0.0
        np.copyto(prev, log_)
        self._primed = True
        self.flux = flux
        # uyarlamali esik
        h = self._hist
        n = self._filled
        self.onset = 0.0
        if n >= 8:
            view = h if n >= FLUX_HISTORY else h[:n]
            mu = float(view.mean()); sd = float(view.std())
            thr = mu + FLUX_K * sd
            if flux > thr and flux > 0.05 and (now - self._last_onset) >= FLUX_REFRACTORY:
                self._last_onset = now
                self.onset = min(1.0, (flux - thr) / (sd * 3.0 + 1e-6) + 0.35)
        h[self._hi] = flux
        self._hi = (self._hi + 1) % FLUX_HISTORY
        self._filled = min(FLUX_HISTORY, n + 1)
        # zarflar: bant ortalama genligi -> yavas sonen tepe ile normalize -> attack/release izleyici
        raw = self._env_raw
        for i, sl in enumerate(self._env_slices):
            acc = 0.0; cnt = 0
            for a, b in sl:
                acc += float(mag[a:b].sum()); cnt += b - a
            raw[i] = acc / max(1, cnt)
        np.maximum(raw, self._env_peak * 0.9975, out=self._env_peak)
        np.maximum(self._env_peak, 1e-3, out=self._env_peak)
        np.divide(raw, self._env_peak, out=raw)
        np.clip(raw, 0.0, 1.0, out=raw)
        env = self.env
        for i in range(env.size):
            c = self._env_coef[i, 0] if raw[i] > env[i] else self._env_coef[i, 1]
            env[i] += (raw[i] - env[i]) * c

    def packet(self) -> dict:
        e = self.env
        return {"o": round(self.onset, 3), "k": round(float(e[0]), 3), "s": round(float(e[1]), 3),
                "v": round(float(e[2]), 3), "a": round(float(e[3]), 3)}


class AudioReactive:
    def __init__(self, emit: Callable[[float, float, float], None], enabled: bool = True,
                 emit_spectrum: Optional[Callable[[list], None]] = None,
                 emit_dsp: Optional[Callable[[dict], None]] = None) -> None:
        self._emit = emit
        self._emit_spectrum = emit_spectrum
        self._emit_dsp = emit_dsp
        self._times = np.zeros(600, dtype=np.float64)   # son 600 kare islem suresi (ms)
        self._ti = 0
        self._tn = 0
        self._enabled = enabled
        self._halt = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._lock = threading.Lock()
        self._buf = np.zeros(FFT_SIZE * 2, dtype=np.float32)
        self._last_data = 0.0
        self._pa = None
        self._stream = None
        self._device_index: Optional[int] = None
        self._rate = 48000
        self._next_try = 0.0
        self._window = np.hanning(FFT_SIZE).astype(np.float32)
        self._smooth = np.zeros(3, dtype=np.float64)
        self._peak = np.full(3, 0.02, dtype=np.float64)
        self.mode = "organic"  # "wasapi" | "organic"
        self._fresh = False
        self._spec_smooth = np.zeros(SPEC_BANDS, dtype=np.float64)
        self._spec_peak = np.full(SPEC_BANDS, 0.02, dtype=np.float64)
        edges = np.geomspace(SPEC_LO, SPEC_HI, SPEC_BANDS + 1)
        self._spec_edges = edges
        self._spec_centers = np.sqrt(edges[:-1] * edges[1:])
        self._samples = np.zeros(FFT_SIZE, dtype=np.float32)
        self._windowed = np.zeros(FFT_SIZE, dtype=np.float32)
        self._bins = FFT_SIZE // 2 + 1
        self._cplx = np.zeros(self._bins, dtype=np.complex64)
        self._mag = np.zeros(self._bins, dtype=np.float32)
        self._raw3 = np.zeros(3)
        self._spec_out = np.zeros(SPEC_BANDS)
        self._prep_rate = 0
        self._prepare(self._rate)

    # ------------------------------------------------------------ kontrol
    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="lunewin-audio", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._halt.set()
        if self._thread is not None:
            self._thread.join(2)
        self._close_stream()

    def set_paused(self, paused: bool) -> None:
        """Game Mode: WASAPI akisini kapat ve FFT/emit dongusunu beklet (CPU ~0)."""
        self._paused = bool(paused)

    def set_enabled(self, enabled: bool) -> None:
        self._enabled = bool(enabled)

    # ------------------------------------------------------------ WASAPI
    def _callback(self, in_data, frame_count, time_info, status):  # noqa: ANN001
        try:
            channels = self._channels
            arr = np.frombuffer(in_data, dtype=np.int16).astype(np.float32) / 32768.0
            if channels > 1:
                usable = (arr.size // channels) * channels
                arr = arr[:usable].reshape(-1, channels).mean(axis=1)
            n = min(arr.size, self._buf.size)
            with self._lock:
                if n:
                    buf = self._buf
                    buf[:-n] = buf[n:]          # yerinde kaydir (yeni dizi yok)
                    buf[-n:] = arr[-n:]
                self._last_data = time.perf_counter()
        except Exception:
            log.exception("loopback callback hatasi")
        return (None, 0)  # paContinue

    def _open_stream(self) -> bool:
        if not PYAUDIO_OK:
            return False
        try:
            if self._pa is None:
                self._pa = pyaudio.PyAudio()
            info = self._pa.get_default_wasapi_loopback()
            self._channels = max(1, int(info["maxInputChannels"]))
            self._rate = int(info["defaultSampleRate"])
            self._stream = self._pa.open(
                format=pyaudio.paInt16,
                channels=self._channels,
                rate=self._rate,
                input=True,
                input_device_index=int(info["index"]),
                frames_per_buffer=1024,
                stream_callback=self._callback,
            )
            self._device_index = int(info["index"])
            self._prepare(self._rate)
            self.mode = "wasapi"
            log.info("WASAPI loopback acildi: %s", info.get("name"))
            return True
        except Exception as exc:
            log.info("WASAPI loopback kullanilamiyor (%s); organik moda geciliyor", exc)
            self._close_stream()
            return False

    def _close_stream(self) -> None:
        stream, self._stream = self._stream, None
        if stream is not None:
            try:
                stream.stop_stream()
                stream.close()
            except Exception:
                log.debug("stream kapatilamadi")
        self._device_index = None
        self.mode = "organic"

    def _default_device_changed(self) -> bool:
        if self._pa is None or self._device_index is None:
            return False
        try:
            current = int(self._pa.get_default_wasapi_loopback()["index"])
            return current != self._device_index
        except Exception:
            return True

    # ------------------------------------------------------------ analiz
    def _prepare(self, rate: int) -> None:
        """Ornekleme hizina bagli tum indeksleri bir kez hesapla."""
        if rate == self._prep_rate:
            return
        self._prep_rate = rate
        hz = rate / FFT_SIZE
        nyq_bin = self._bins - 1
        self._band3 = []
        for lo, hi in BANDS.values():
            a = max(1, int(lo / hz)); b = min(nyq_bin, int(min(hi, rate / 2 - 1) / hz) + 1)
            self._band3.append((a, max(a + 1, b)))
        e = np.clip((self._spec_edges / hz).astype(np.int64), 1, nyq_bin)
        self._spec_starts = e[:-1].copy()
        self._spec_valid = e[:-1] < nyq_bin
        pos = np.clip(self._spec_centers / hz, 0, nyq_bin - 1)
        self._ip0 = pos.astype(np.int64)
        self._ipf = (pos - self._ip0).astype(np.float64)
        self._ipa = np.zeros(SPEC_BANDS); self._ipb = np.zeros(SPEC_BANDS)
        self.sf = SuperFlux(self._bins, rate, FFT_SIZE)

    def _analyze(self, now: Optional[float] = None) -> np.ndarray:
        with self._lock:
            fresh = (time.perf_counter() - self._last_data) < SILENCE_AFTER
            np.copyto(self._samples, self._buf[-FFT_SIZE:])
        self._fresh = bool(fresh)
        if not self._fresh:
            self._spec_out.fill(0)
            self.sf.silence()
            return np.zeros(3)
        t0 = time.perf_counter_ns()
        np.multiply(self._samples, self._window, out=self._windowed)
        try:
            np.fft.rfft(self._windowed, out=self._cplx)      # numpy >= 2.0
        except TypeError:
            self._cplx[:] = np.fft.rfft(self._windowed)
        mag = self._mag
        np.abs(self._cplx, out=mag)
        mag *= 1.0 / (FFT_SIZE / 4.0)
        raw = self._raw3
        for i, (a, b) in enumerate(self._band3):
            raw[i] = float(mag[a:b].max())
        self._band_spectrum(mag)
        self.sf.process(mag, self._spec_out, time.perf_counter() if now is None else now)
        self._record_time((time.perf_counter_ns() - t0) / 1e6)
        return raw

    def _band_spectrum(self, mag: np.ndarray) -> None:
        """64 logaritmik bant: bant icindeki en yuksek bin (reduceat); dar bantlarda merkez frekansa enterpolasyon."""
        out = self._spec_out
        out[:] = np.maximum.reduceat(mag, self._spec_starts)
        np.take(mag, self._ip0, out=self._ipa); np.take(mag, self._ip0 + 1, out=self._ipb)
        self._ipb -= self._ipa; self._ipb *= self._ipf; self._ipa += self._ipb
        np.maximum(out, self._ipa, out=out)
        out[~self._spec_valid] = 0.0

    def _record_time(self, ms: float) -> None:
        self._times[self._ti] = ms
        self._ti = (self._ti + 1) % self._times.size
        self._tn = min(self._times.size, self._tn + 1)

    def stats(self) -> dict:
        """DSP islem suresi (FFT + 64 bant + SuperFlux + zarflar), ms."""
        if self._tn == 0:
            return {"frames": 0}
        v = self._times[:self._tn]
        return {"frames": int(self._tn), "p50": round(float(np.percentile(v, 50)), 3),
                "p95": round(float(np.percentile(v, 95)), 3), "max": round(float(v.max()), 3)}

    def _normalize_spectrum(self, raw: np.ndarray) -> np.ndarray:
        self._spec_peak = np.maximum(raw, self._spec_peak * 0.9965)
        self._spec_peak = np.maximum(self._spec_peak, 0.02)
        # sessiz bantlarin gurultusu tavana firlamasin: genel zirvenin %30'u alt sinir
        ref = np.maximum(self._spec_peak, 0.30 * float(self._spec_peak.max()))
        return np.clip((raw / ref) ** 1.25, 0.0, 1.0)

    @staticmethod
    def _organic_spectrum(t: float) -> np.ndarray:
        """WASAPI yok / muzik duraklatildi: pürüzsüz, cok frekansli sinus dalgasi."""
        k = np.arange(SPEC_BANDS, dtype=np.float64)
        v = (0.30
             + 0.20 * np.sin(2 * math.pi * (0.32 + 0.017 * k) * t + k * 0.45)
             + 0.12 * np.sin(2 * math.pi * 0.78 * t - k * 0.31)
             + 0.07 * np.sin(2 * math.pi * 0.17 * t + k * 0.93))
        v *= 1.0 - 0.35 * (k / (SPEC_BANDS - 1))
        return np.clip(v, 0.0, 1.0)

    def _normalize(self, raw: np.ndarray) -> np.ndarray:
        self._peak = np.maximum(raw, self._peak * 0.9965)
        self._peak = np.maximum(self._peak, 0.02)
        return np.clip((raw / self._peak) ** 1.35, 0.0, 1.0)

    @staticmethod
    def _organic(t: float) -> np.ndarray:
        sub = 0.42 + 0.22 * math.sin(2 * math.pi * 0.55 * t) + 0.10 * math.sin(2 * math.pi * 0.23 * t + 1.1)
        mid = 0.36 + 0.18 * math.sin(2 * math.pi * 0.80 * t + 0.7) + 0.08 * math.sin(2 * math.pi * 0.37 * t)
        high = 0.28 + 0.14 * math.sin(2 * math.pi * 1.30 * t + 2.0) + 0.06 * math.sin(2 * math.pi * 0.61 * t + 0.3)
        return np.clip(np.array([sub, mid, high]), 0.0, 1.0)

    # ------------------------------------------------------------ dongu
    def _run(self) -> None:
        period = 1.0 / RATE_HZ
        t_start = time.perf_counter()
        next_tick = t_start
        while not self._halt.is_set():
            if getattr(self, "_paused", False):
                if self._stream is not None:
                    self._close_stream()
                self._halt.wait(0.25)
                next_tick = time.perf_counter()
                continue
            now = time.perf_counter()
            try:
                if self._enabled:
                    if self._stream is not None and self._default_device_changed():
                        self._close_stream()
                    if self._stream is None and now >= self._next_try:
                        if not self._open_stream():
                            self._next_try = now + RETRY_SECONDS
                else:
                    if self._stream is not None:
                        self._close_stream()
                if self._enabled and self._stream is not None:
                    target = self._normalize(self._analyze())
                    # sessizlik / duraklatma: cubuklar SPEC_FLOOR'a yumusakca soner (sahte animasyon yok)
                    spec_target = (self._normalize_spectrum(self._spec_out) if self._fresh
                                   else np.zeros(SPEC_BANDS))
                else:
                    target = self._organic(now - t_start)
                    spec_target = self._organic_spectrum(now - t_start)
                    self.sf.silence()
                rising = target > self._smooth
                coef = np.where(rising, ATTACK, RELEASE)
                self._smooth = self._smooth + (target - self._smooth) * coef
                self._emit(float(self._smooth[0]), float(self._smooth[1]), float(self._smooth[2]))
                if self._emit_spectrum is not None:
                    s_coef = np.where(spec_target > self._spec_smooth, SPEC_ATTACK, SPEC_RELEASE)
                    self._spec_smooth = self._spec_smooth + (spec_target - self._spec_smooth) * s_coef
                    spatial = np.convolve(np.pad(self._spec_smooth, 1, mode="edge"), SPEC_KERNEL, mode="valid")
                    out = np.maximum(spatial, SPEC_FLOOR)
                    self._emit_spectrum([round(float(x), 3) for x in out])
                if self._emit_dsp is not None:
                    self._emit_dsp(self.sf.packet())
            except Exception:
                log.exception("ses dongusu hatasi")
                self._close_stream()
                self._next_try = time.perf_counter() + RETRY_SECONDS
            next_tick += period
            delay = next_tick - time.perf_counter()
            if delay < -0.25:
                next_tick = time.perf_counter()
                delay = 0.0
            if delay > 0:
                self._halt.wait(delay)


def benchmark(frames: int = 3000, rate: int = 48000) -> dict:
    """Sentetik muzik (kick + snare gurultusu + vokal sinusu) ile DSP suresini olc."""
    ar = AudioReactive(lambda *_: None, enabled=False)
    ar._prepare(rate)
    t = np.arange(FFT_SIZE) / rate
    rng = np.random.default_rng(1)
    onsets = 0
    for f in range(frames):
        phase = (f % 30) / 30.0
        kick = np.sin(2 * np.pi * 60 * t) * (1.0 if phase < 0.12 else 0.05)
        snare = rng.standard_normal(FFT_SIZE) * (0.4 if 0.5 <= phase < 0.58 else 0.02)
        vocal = 0.3 * np.sin(2 * np.pi * (440 + 30 * np.sin(f * 0.05)) * t)
        ar._buf[-FFT_SIZE:] = (kick + snare + vocal).astype(np.float32) * 0.5
        ar._last_data = time.perf_counter()
        ar._analyze(now=f / 60.0)
        onsets += 1 if ar.sf.onset > 0 else 0
    out = ar.stats()
    out["onsets"] = onsets
    out["expected_onsets"] = frames // 30 * 2
    return out


if __name__ == "__main__":
    import sys
    if "--bench" in sys.argv:
        print("SuperFlux DSP benchmark:", benchmark())
