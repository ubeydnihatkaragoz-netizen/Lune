"""Windows SMTC medya servisi: milisaniye enterpolasyon saati, seek/drift tespiti, kapak hash'leme."""
from __future__ import annotations

import asyncio
import hashlib
import logging
import sys
import threading
import time
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any, Callable, Optional

from . import color_engine

log = logging.getLogger("lunewin.media")

DRIFT_LIMIT = 0.75          # saniye: guvenilmez (zaman damgasiz) gozlemde sert esik
from core.playback_clock import PlaybackClock
POLL_INTERVAL = 0.25
PROPS_EVERY = 2             # her 2 turda bir meta veri
NONE_GRACE = 3.0            # s: SMTC anlik bos/Changing dondururse "medya yok"a hemen gecme
PAUSE_GRACE = 0.6           # s: Playing -> Paused anlik dalgalanmasini yut
COVER_CHECKS = 4            # ayni parca icin kapak yeniden dogrulama sayisi
COVER_MAX_TRIES = 12
MAX_COVER_BYTES = 16 * 1024 * 1024

APP_RANK = ("spotify", "applemusic", "apple", "music.youtube", "youtube", "chrome", "msedge", "firefox", "brave", "opera")


def _load_backend() -> Optional[SimpleNamespace]:
    """winsdk (Python < 3.12) veya winrt-* (Python >= 3.12) icin uyumluluk katmani."""
    if sys.platform != "win32":
        return None
    order = ("winrt", "winsdk") if sys.version_info >= (3, 12) else ("winsdk", "winrt")
    for name in order:
        try:
            if name == "winrt":
                from winrt.windows.media.control import (  # type: ignore[import-not-found]
                    GlobalSystemMediaTransportControlsSessionManager as Manager,
                    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
                )
                from winrt.windows.storage.streams import (  # type: ignore[import-not-found]
                    Buffer, DataReader, InputStreamOptions,
                )
            else:
                from winsdk.windows.media.control import (  # type: ignore[import-not-found]
                    GlobalSystemMediaTransportControlsSessionManager as Manager,
                    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
                )
                from winsdk.windows.storage.streams import (  # type: ignore[import-not-found]
                    Buffer, DataReader, InputStreamOptions,
                )
            return SimpleNamespace(name=name, Manager=Manager, Status=Status, Buffer=Buffer,
                                   DataReader=DataReader, InputStreamOptions=InputStreamOptions)
        except Exception as exc:
            log.info("%s backend yuklenemedi: %s", name, exc)
    return None


BACKEND = _load_backend()


def _repeat_enum() -> Any:
    """MediaPlaybackAutoRepeatMode (winrt-Windows.Media / winsdk). Yoksa None: tamsayi denenir."""
    if BACKEND is None:
        return None
    try:
        if BACKEND.name == "winrt":
            from winrt.windows.media import MediaPlaybackAutoRepeatMode  # type: ignore[import-not-found]
        else:
            from winsdk.windows.media import MediaPlaybackAutoRepeatMode  # type: ignore[import-not-found]
        return MediaPlaybackAutoRepeatMode
    except Exception:
        return None


def friendly_app(app_id: str) -> str:
    low = (app_id or "").lower()
    if "spotify" in low:
        return "Spotify"
    if "applemusic" in low or "apple" in low:
        return "Apple Music"
    if "music.youtube" in low or "ytmusic" in low:
        return "YouTube Music"
    for needle, label in (("chrome", "Chrome"), ("msedge", "Edge"), ("edge", "Edge"), ("firefox", "Firefox"),
                          ("brave", "Brave"), ("opera", "Opera"), ("vivaldi", "Vivaldi")):
        if needle in low:
            return label
    base = (app_id or "").split("!")[0].split("\\")[-1]
    return base.replace(".exe", "") or "Medya"


def _rank(app_id: str) -> int:
    low = (app_id or "").lower()
    for i, needle in enumerate(APP_RANK):
        if needle in low:
            return i
    return len(APP_RANK)


# Geriye uyum: eski ad -> drift-corrected PlaybackClock
MediaClock = PlaybackClock


class MediaService:
    def __init__(self, emit: Callable[[str, dict[str, Any]], None]) -> None:
        self._emit = emit
        self.clock = MediaClock()
        self._thread: Optional[threading.Thread] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._ready = threading.Event()
        self._halt = threading.Event()
        self._session: Any = None
        self._session_app = ""
        self._key: Optional[tuple] = None
        self._duration = 0.0
        self._tick = 0
        self._props: Any = None
        self._has_media = False
        self._last_cover_hash: Optional[str] = None
        self._cover_tries = 0
        self._cover_checks = 0
        self._cover_fallback_sent = False
        self._last_playing: Optional[bool] = None
        self._last_logged = 0.0
        self._miss_since: Optional[float] = None
        self._pause_since: Optional[float] = None

    # ------------------------------------------------------------ yasam dongusu
    def start(self) -> None:
        self._thread = threading.Thread(target=self._thread_main, name="lunewin-media", daemon=True)
        self._thread.start()
        self._ready.wait(5)

    def stop(self) -> None:
        self._halt.set()
        if self._thread is not None:
            self._thread.join(2)

    def snapshot(self) -> dict[str, Any]:
        return {"position": self.clock.now(), "playing": self.clock.playing,
                "rate": self.clock.rate, "duration": self._duration}

    def _thread_main(self) -> None:
        try:
            asyncio.run(self._main())
        except Exception:
            log.exception("medya servisi coktu")

    async def _main(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._ready.set()
        if BACKEND is None:
            log.warning("SMTC kullanilamiyor; medya algilama kapali (uygulama bos modda calisir)")
            self._emit("none", {})
            while not self._halt.is_set():
                await asyncio.sleep(1.0)
            return
        manager = None
        while not self._halt.is_set():
            try:
                if manager is None:
                    manager = await BACKEND.Manager.request_async()
                await self._poll(manager)
            except asyncio.CancelledError:
                raise
            except Exception:
                now = time.monotonic()
                if now - self._last_logged > 10:
                    log.exception("SMTC sorgusu basarisiz")
                    self._last_logged = now
                manager = None
                self._set_none()
                await asyncio.sleep(2.0)
            await asyncio.sleep(POLL_INTERVAL)

    # ------------------------------------------------------------ oturum secimi
    def _choose(self, manager: Any) -> Optional[tuple[Any, bool]]:
        sessions = list(manager.get_sessions())
        if not sessions:
            return None
        S = BACKEND.Status
        playing: list[Any] = []
        paused: list[Any] = []
        for s in sessions:
            try:
                st = s.get_playback_info().playback_status
            except Exception:
                continue
            if st == S.PLAYING:
                playing.append(s)
            elif st == S.PAUSED:
                paused.append(s)
            elif self._session is not None and s.source_app_user_model_id == self._session_app:
                # Changing / Opened / bilinmeyen: mevcut oturum son bilinen durumuyla devam eder
                (playing if self._last_playing else paused).append(s)
        current_id = ""
        try:
            cur = manager.get_current_session()
            current_id = cur.source_app_user_model_id if cur else ""
        except Exception:
            current_id = ""
        if playing:
            playing.sort(key=lambda s: (0 if s.source_app_user_model_id == current_id else 1,
                                        _rank(s.source_app_user_model_id)))
            return playing[0], True
        if paused:
            # kararlilik: mevcut oturum hala duraklatilmis olarak duruyorsa ona bagli kal
            for s in paused:
                if self._session is not None and s.source_app_user_model_id == self._session_app:
                    return s, False
            paused.sort(key=lambda s: (0 if s.source_app_user_model_id == current_id else 1,
                                       _rank(s.source_app_user_model_id)))
            return paused[0], False
        return None

    # ------------------------------------------------------------ poll
    async def _poll(self, manager: Any) -> None:
        choice = self._choose(manager)
        if choice is None:
            self._set_none()
            return
        session, playing = choice
        app_id = session.source_app_user_model_id
        if session is not self._session or app_id != self._session_app:
            self._session = session
            self._session_app = app_id
            self._props = None
        self._tick += 1

        if self._props is None or self._tick % PROPS_EVERY == 0:
            props = await session.try_get_media_properties_async()
            if props is not None:
                self._props = props
        props = self._props
        if props is None:
            self._set_none()
            return

        title = props.title or ""
        artist = props.artist or ""
        album = props.album_title or ""
        if not title and not artist:
            self._set_none()
            return
        self._miss_since = None

        timeline = session.get_timeline_properties()
        pb = session.get_playback_info()
        rate = 1.0
        try:
            if pb.playback_rate:
                rate = float(pb.playback_rate)
        except Exception:
            rate = 1.0
        duration = self._duration_of(timeline)
        position, self._fresh_obs = self._observed_position(timeline, playing, rate, duration)

        key = (app_id, title, artist, album)
        if key != self._key:
            self._key = key
            self._cover_tries = 0
            self._cover_checks = 0
            self._cover_fallback_sent = False
            self._duration = duration
            self.clock.reset(position, playing, rate)
            self._last_playing = playing
            self._has_media = True
            self._emit("track", {
                "title": title, "artist": artist, "album": album, "duration": duration,
                "position": position, "playing": playing, "rate": rate,
                "app": friendly_app(app_id),
            })
        else:
            self._sync(position, playing, rate, duration)

        await self._maybe_cover(props)

    @staticmethod
    def _duration_of(timeline: Any) -> float:
        try:
            end = timeline.end_time.total_seconds()
            start = timeline.start_time.total_seconds()
            return max(0.0, end - start)
        except Exception:
            return 0.0

    @staticmethod
    def _observed_position(timeline: Any, playing: bool, rate: float, duration: float) -> tuple[float, bool]:
        """(konum, guvenilir_mi). Guvenilir = LastUpdatedTime ile monotonik ileri tasinabildi."""
        reliable = False
        try:
            pos = timeline.position.total_seconds()
        except Exception:
            return 0.0, False
        if playing:
            try:
                updated = timeline.last_updated_time
                if updated.tzinfo is None:
                    updated = updated.replace(tzinfo=timezone.utc)
                if updated.year > 2000:
                    elapsed = (datetime.now(timezone.utc) - updated).total_seconds()
                    if elapsed > 0:
                        if duration > 0:
                            elapsed = min(elapsed, max(duration - pos, 0.0))
                        pos += elapsed * rate
                        reliable = elapsed < 30.0
            except Exception:
                log.debug("last_updated_time okunamadi")
        return max(0.0, pos), reliable

    def _sync(self, position: float, playing: bool, rate: float, duration: float) -> None:
        reason: Optional[str] = None
        if playing:
            self._pause_since = None
        predicted = self.clock.now()
        if playing != self._last_playing:
            if not playing and self._last_playing:
                # Playing -> Paused: anlik dalgalanmayi yut (PAUSE_GRACE)
                now = time.monotonic()
                if self._pause_since is None:
                    self._pause_since = now
                    return
                if now - self._pause_since < PAUSE_GRACE:
                    return
            self._pause_since = None
            reason = "state"
        elif playing and abs(position - predicted) > DRIFT_LIMIT and self._pause_since is None:
            reason = "seek"
        elif not playing and abs(position - predicted) > 0.25:
            reason = "seek"
        elif abs(rate - self.clock.rate) > 1e-3:
            reason = "rate"
        elif duration > 0 and abs(duration - self._duration) > 0.5:
            reason = "duration"
        elif playing and getattr(self, "_fresh_obs", False):
            # drift-corrected: <20ms dokunma, 20-50 yumusak, 50-150 hizli lerp, >150 seek
            corr = self.clock.correct(position)
            if corr.action == "none":
                return
            self._emit("sync", {"position": self.clock.now(), "playing": playing, "rate": rate,
                                "duration": duration, "reason": "seek" if corr.action == "seek" else "drift",
                                "lerp": corr.lerp, "errMs": round(corr.error_ms, 1)})
            return
        if reason is None:
            return
        self._last_playing = playing
        self._duration = duration
        self.clock.reset(position if reason != "duration" else predicted, playing, rate)
        self._emit("sync", {"position": self.clock.base, "playing": playing, "rate": rate,
                            "duration": duration, "reason": reason})

    def _set_none(self, force: bool = False) -> None:
        if not (self._has_media or self._key is not None):
            return
        now = time.monotonic()
        if not force:
            if self._miss_since is None:
                self._miss_since = now
                return
            if now - self._miss_since < NONE_GRACE:
                return
        log.info("[SLEEP] reason=smtc_no_media (%.1fs bos/Changing)", now - (self._miss_since or now))
        self._miss_since = None
        self._has_media = False
        self._key = None
        self._session = None
        self._session_app = ""
        self._duration = 0.0
        self._last_playing = None
        self.clock.reset(0.0, False)
        self._emit("none", {})

    # ------------------------------------------------------------ kapak
    async def _maybe_cover(self, props: Any) -> None:
        if self._cover_tries >= COVER_MAX_TRIES or self._cover_checks >= COVER_CHECKS:
            return
        self._cover_tries += 1
        data: Optional[bytes] = None
        thumb = getattr(props, "thumbnail", None)
        if thumb is not None:
            try:
                data = await self._read_thumbnail(thumb)
            except Exception:
                log.debug("kapak okunamadi", exc_info=True)
        if not data:
            if self._cover_tries >= 3 and not self._cover_fallback_sent:
                self._cover_fallback_sent = True
                self._last_cover_hash = None
                self._emit("cover", {"hash": None, "data": None, "palette": color_engine.fallback_palette()})
            return
        self._cover_checks += 1
        digest = hashlib.sha256(data).hexdigest()
        if digest == self._last_cover_hash:
            return  # kapak degismedi: renk cikarimi ve base64 aktarimi tekrarlanmaz
        loop = asyncio.get_running_loop()
        uri, palette = await loop.run_in_executor(None, color_engine.process_cover, data)
        self._last_cover_hash = digest
        self._emit("cover", {"hash": digest, "data": uri, "palette": palette})

    async def _read_thumbnail(self, ref: Any) -> Optional[bytes]:
        stream = await ref.open_read_async()
        try:
            size = int(stream.size)
            if size <= 0 or size > MAX_COVER_BYTES:
                return None
            buf = BACKEND.Buffer(size)
            await stream.read_async(buf, size, BACKEND.InputStreamOptions.READ_AHEAD)
            length = int(buf.length)
            try:
                return bytes(memoryview(buf))[:length]
            except TypeError:
                reader = BACKEND.DataReader.from_buffer(buf)
                arr = bytearray(length)
                reader.read_bytes(arr)
                return bytes(arr)
        finally:
            try:
                stream.close()
            except Exception:
                log.debug("thumbnail stream kapatilamadi")

    # ------------------------------------------------------------ komutlar
    def media_play_pause(self) -> None:
        """session.try_toggle_play_pause_async()"""
        self.command("play_pause")

    def media_next(self) -> None:
        """session.try_skip_next_async()"""
        self.command("next")

    def media_previous(self) -> None:
        """session.try_skip_previous_async()"""
        self.command("prev")

    def media_repeat(self) -> None:
        """session.try_change_auto_repeat_mode_async(): Kapali -> Liste -> Parca -> Kapali."""
        self.command("repeat")

    def command(self, name: str, arg: float = 0.0) -> None:
        loop = self._loop
        if loop is None or BACKEND is None:
            return
        asyncio.run_coroutine_threadsafe(self._command(name, arg), loop)

    async def _cycle_repeat(self, session: Any) -> None:
        current = 0
        try:
            mode = session.get_playback_info().auto_repeat_mode
            current = int(mode.value if hasattr(mode, "value") else mode) if mode is not None else 0
        except Exception:
            current = 0
        nxt = {0: 2, 2: 1, 1: 0}.get(current, 0)  # NONE(0) -> LIST(2) -> TRACK(1) -> NONE
        enum = _repeat_enum()
        value = enum(nxt) if enum is not None else nxt
        ok = await session.try_change_auto_repeat_mode_async(value)
        self._emit("repeat", {"mode": ("off", "track", "list")[nxt], "ok": bool(ok)})

    async def _command(self, name: str, arg: float) -> None:
        session = self._session
        if session is None:
            return
        try:
            if name == "play_pause":
                await session.try_toggle_play_pause_async()
            elif name == "next":
                await session.try_skip_next_async()
            elif name == "prev":
                await session.try_skip_previous_async()
            elif name == "seek":
                await session.try_change_playback_position_async(int(max(0.0, arg) * 10_000_000))
            elif name == "repeat":
                await self._cycle_repeat(session)
        except Exception:
            log.exception("medya komutu basarisiz: %s", name)
