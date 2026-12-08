"""LuneWin - Windows 11 muzik ekran koruyucusu / sarki sozu katmani. Orkestrasyon."""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Optional

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

from core import game_mode  # noqa: E402
from core.config_manager import (  # noqa: E402
    APP_DIR, BUILTIN_PRESETS, BUILTIN_TARGET, CACHE_PATH, DEFAULT_FAVORITES, FULL_MODES, LOG_PATH, PRESET_KEYS,
    PRESET_LABELS, SCENE_LABELS, STUDIO_SCENES, VALIDATORS, ConfigManager,
)


def setup_logging(debug: bool) -> None:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    root = logging.getLogger()
    root.setLevel(logging.DEBUG if debug else logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        fh = RotatingFileHandler(LOG_PATH, maxBytes=1_000_000, backupCount=2, encoding="utf-8")
        fh.setFormatter(fmt)
        root.addHandler(fh)
    except OSError:
        sys.stderr.write("Gunluk dosyasi acilamadi\n")
    # Ikinci kopya: proje klasorunde logs/lunewin.log (kolay paylasim / teshis)
    try:
        proj_logs = Path(__file__).resolve().parent / "logs"
        proj_logs.mkdir(exist_ok=True)
        fh2 = RotatingFileHandler(proj_logs / "lunewin.log", maxBytes=1_000_000, backupCount=1, encoding="utf-8")
        fh2.setFormatter(fmt)
        root.addHandler(fh2)
    except OSError:
        pass
    if sys.stderr is not None:
        sh = logging.StreamHandler(sys.stderr)
        sh.setFormatter(fmt)
        root.addHandler(sh)

    def hook(exc_type, exc, tb):  # noqa: ANN001
        logging.getLogger("lunewin").critical("Yakalanmamis hata", exc_info=(exc_type, exc, tb))

    sys.excepthook = hook


def configure_chromium(selftest: bool) -> None:
    # v4.3 kararlilik: Windows 11'de titreme/yirtilma/siyah kare kaynagi olabilen agresif GPU bayraklari KAPALI
    # (zero-copy, native GPU memory buffer, blocklist yok sayma). DirectComposition video overlay (MPO ile cakisan
    # katman) devre disi. Eski performans bayraklarina donmek icin: set LUNEWIN_GPU_FLAGS=perf
    flags = [
        "--enable-gpu-rasterization", "--disable-features=CalculateNativeWinOcclusion",
        "--disable-direct-composition-video-overlays",
        "--enable-features=CanvasOopRasterization", "--autoplay-policy=no-user-gesture-required",
    ]
    if os.environ.get("LUNEWIN_GPU_FLAGS", "").lower() == "perf":
        flags += ["--ignore-gpu-blocklist", "--enable-zero-copy", "--enable-native-gpu-memory-buffers"]
    if selftest or sys.platform != "win32":
        flags += ["--no-sandbox", "--disable-gpu"]
    existing = os.environ.get("QTWEBENGINE_CHROMIUM_FLAGS", "")
    os.environ["QTWEBENGINE_CHROMIUM_FLAGS"] = (existing + " " + " ".join(flags)).strip()


# ======================================================================================
#  Orkestrasyon: Bridge (QWebChannel), LuneController (medya/ses/soz/pencere/tepsi/kisayol)
# ======================================================================================
def build_controller_classes():
    """Qt importlari Qt hazir olduktan sonra yapilir."""
    from PySide6.QtCore import QObject, QPoint, QRectF, QTimer, Qt, Signal, Slot
    from PySide6.QtGui import QCursor
    from PySide6.QtGui import QAction, QActionGroup, QBrush, QColor, QFont, QGuiApplication, QIcon, QPainter, QPixmap
    from PySide6.QtWidgets import QApplication, QMenu, QSystemTrayIcon

    from core import hotkey_manager as hk
    from core.audio_reactive import AudioReactive
    from core.lyrics_engine import LyricsEngine, song_key
    from core.media_service import MediaService
    from core.window_manager import LunePage, WindowManager, idle_seconds

    log = logging.getLogger("lunewin.app")
    MODE_LABELS = dict(SCENE_LABELS)  # 4 klasik + 6 studyo sahnesi
    ROLE_LABELS = {"fullscreen": "Tam Ekran (genel mod)", **MODE_LABELS, "overlay": "Verci Desktop Overlay",
                   "secondary": "İkincil (Büyük Söz + Saat)", "off": "Kapalı"}
    FULL_KIND = ("fullscreen",) + FULL_MODES
    NON_SETTABLE = ("monitor_roles", "custom_presets", "welcome_shown", "autostart")

    class Bridge(QObject):
        event = Signal(str)
        audio = Signal(float, float, float)
        spectrum = Signal(str)  # 64 bantli logaritmik spektrum (JSON dizi), ~60 Hz
        dsp = Signal(str)       # SuperFlux paketi {"o":onset,"k":kick,"s":snare,"v":vocal,"a":ambient}, ~60 Hz

        def __init__(self, controller: "LuneController") -> None:
            super().__init__()
            self._c = controller

        @Slot(result=str)
        def getSnapshot(self) -> str:  # noqa: N802
            return json.dumps(self._c.snapshot(), ensure_ascii=False)

        @Slot()
        def mediaPlayPause(self) -> None:  # noqa: N802
            self._c.media.media_play_pause()

        @Slot()
        def mediaNext(self) -> None:  # noqa: N802
            self._c.media.media_next()

        @Slot()
        def mediaPrevious(self) -> None:  # noqa: N802
            self._c.media.media_previous()

        @Slot()
        def mediaRepeat(self) -> None:  # noqa: N802
            self._c.media.media_repeat()

        @Slot(str, str)
        def command(self, name: str, payload: str) -> None:
            try:
                data = json.loads(payload) if payload else {}
            except ValueError:
                data = {}
            self._c.handle_command(name, data if isinstance(data, dict) else {})

    class LuneController(QObject):
        _post = Signal(str, object)

        def __init__(self, app: QApplication, config: ConfigManager, cache_path: Path, ui_index: Path, selftest: float) -> None:
            super().__init__()
            self.app = app
            self.cfg = config
            self.selftest = selftest
            self.override: dict[str, str] = {}
            self.screensaver = False
            self.track: Optional[dict[str, Any]] = None
            self.cover: Optional[dict[str, Any]] = None
            self.lyrics: Optional[dict[str, Any]] = None
            self.lyrics_loading = False
            self.sync_state: dict[str, Any] = {"position": 0.0, "playing": False, "rate": 1.0, "duration": 0.0}
            self.offset = 0
            self.has_media = False
            self.song_key = ""
            self.audio_levels = (0.0, 0.0, 0.0)
            self.roles: dict[str, str] = {}
            self.history: list[dict[str, Any]] = []
            # Dynamic Island: JS'in bildirdigi kapsul hitbox'lari (pencere icinde CSS px) ve acik durumlar
            self.island_rects: dict[str, tuple[float, float, float, float]] = {}
            self.island_open: dict[str, bool] = {}
            self.island_leave: dict[str, float] = {}
            self.island_timer = QTimer(self)
            self.island_timer.setInterval(50)
            self.island_timer.timeout.connect(self._island_tick)
            # Auto Game Mode
            self.game_on = False
            self._game_cand = False
            self._game_cand_since = 0.0
            self._game_cand_why = ""
            self.game_timer = QTimer(self)
            self.game_timer.setInterval(1750)
            self.game_timer.timeout.connect(self._game_tick)  # son calan parcalar (en yeni basta), kapak dahil

            self.bridge = Bridge(self)
            self._post.connect(self._on_worker)
            self.wm = WindowManager(self.bridge, ui_index, self)
            self.media = MediaService(lambda t, p: self._post.emit(t, p))
            self.lyric_engine = LyricsEngine(lambda t, p: self._post.emit(t, p), cache_path)
            self.lyric_engine.better_enabled = bool(self.cfg.get("lyrics_betterlyrics", True))
            from core.search_service import SearchService
            from core.connect_spotify import SpotifyAuth
            self.sp_auth = SpotifyAuth(APP_DIR / "spotify_auth.json")
            self.sp_auth.client_id = str(self.cfg.get("spotify_client_id", ""))
            self.search = SearchService(lambda t, p: self._post.emit(t, p), self.sp_auth)
            self.search.source = str(self.cfg.get("search_source", "spotify"))
            self.audio = AudioReactive(lambda a, b, c: self.bridge.audio.emit(a, b, c), self.cfg.get("audio_reactive", True),
                                       emit_spectrum=lambda arr: self.bridge.spectrum.emit(json.dumps(arr)),
                                       emit_dsp=lambda d: self.bridge.dsp.emit(json.dumps(d, separators=(",", ":"))))
            self.hotkeys = hk.HotkeyManager()
            self.tray: Optional[QSystemTrayIcon] = None
            self.menu: Optional[QMenu] = None
            self.idle_timer = QTimer(self)
            self.idle_timer.setInterval(1000)
            self.idle_timer.timeout.connect(self._check_idle)
            app.screenAdded.connect(lambda _s: self.relayout())
            app.screenRemoved.connect(lambda _s: self.relayout())
            for sc in app.screens():
                sc.availableGeometryChanged.connect(lambda _g: self.send("monitors", self.monitors_info()))
            self._prev_mode = self.cfg.get("fullscreen_mode", "stack")
            self._save_timer = QTimer(self)
            self._save_timer.setSingleShot(True)
            self._save_timer.setInterval(300)
            self._save_timer.timeout.connect(self.cfg.save)

        # ------------------------------------------------------------ yasam
        def start(self) -> None:
            self.lyric_engine.start()
            self.media.start()
            self.audio.start()
            self._register_hotkeys()
            self._build_tray()
            self.relayout()
            self.idle_timer.start()
            self.game_timer.start()
            self._sync_island_timer()
            if self.cfg.get("autostart", False) != self.cfg.is_autostart_enabled() and sys.platform == "win32":
                self.cfg.set("autostart", self.cfg.is_autostart_enabled())
            if not self.cfg.get("welcome_shown", False) and self.tray is not None:
                self.tray.showMessage("LuneWin çalışıyor",
                                      "Ctrl+Alt+L: Tam Ekran ↔ Overlay · Ctrl+Alt+S: Ayarlar · Ctrl+Alt+M: Sonraki sahne · Ctrl+Alt+A: AMOLED",
                                      QSystemTrayIcon.MessageIcon.Information, 6000)
                self.cfg.set("welcome_shown", True)
            if self.hotkeys.failed:
                log.warning("Kaydedilemeyen kisayollar: %s", ", ".join(self.hotkeys.failed))
            if self.selftest > 0:
                QTimer.singleShot(1500, self._selftest_inject)
                QTimer.singleShot(int(self.selftest * 1000), self._selftest_finish)

        def shutdown(self) -> None:
            self.idle_timer.stop()
            self.island_timer.stop()
            self.game_timer.stop()
            if self._save_timer.isActive():
                self._save_timer.stop()
                self.cfg.save()
            self.hotkeys.unregister_all()
            self.audio.stop()
            self.media.stop()
            self.lyric_engine.stop()
            self.wm.close_all()
            if self.tray is not None:
                self.tray.hide()

        def quit(self) -> None:
            self.app.quit()

        # ------------------------------------------------------------ yayin
        def send(self, etype: str, data: Any) -> None:
            self.bridge.event.emit(json.dumps({"type": etype, "data": data}, ensure_ascii=False))

        def monitors_info(self) -> list[dict[str, Any]]:
            primary = QGuiApplication.primaryScreen()
            info = []
            for i, sc in enumerate(QGuiApplication.screens()):
                geo = sc.geometry()
                av = sc.availableGeometry()
                insets = {"top": max(0, av.top() - geo.top()), "left": max(0, av.left() - geo.left()),
                          "bottom": max(0, geo.bottom() - av.bottom()), "right": max(0, geo.right() - av.right())}
                info.append({"insets": insets,
                    "id": self.wm.screen_id(i), "name": sc.name(),
                    "label": f"Monitör {i + 1} · {geo.width()}×{geo.height()}" + (" · Ana" if sc is primary else ""),
                    "primary": sc is primary, "role": self.cfg.monitor_role(sc.name(), sc is primary),
                })
            return info

        def snapshot(self) -> dict[str, Any]:
            sync = dict(self.sync_state)
            if self.has_media:
                sync.update(self.media.snapshot())
            return {
                "settings": self.cfg.all(), "monitors": self.monitors_info(), "roles": self.roles,
                "hasMedia": self.has_media, "track": self.track, "cover": self.cover,
                "lyrics": self.lyrics, "lyricsLoading": self.lyrics_loading, "sync": sync, "history": self.history,
                "offset": self.offset, "drawer": self.wm.drawer_wid(), "gameMode": self.game_on, "presetKeys": list(PRESET_KEYS), "audio": list(self.audio_levels),
            }

        # ------------------------------------------------------------ worker olaylari (GUI thread)
        def _remember_track(self, new: dict[str, Any]) -> None:
            """Yeni parca gelince oncekini (kapagiyla) gecmisin basina ekle: Son Calanlar paneli / kavisli mini oynatici."""
            old = self.track
            if not old or (old.get("title"), old.get("artist")) == (new.get("title"), new.get("artist")):
                return
            entry = {"title": old.get("title", ""), "artist": old.get("artist", ""), "app": old.get("app", ""),
                     "cover": (self.cover or {}).get("data")}
            self.history = [entry] + [h for h in self.history if (h["title"], h["artist"]) != (entry["title"], entry["artist"])]
            self.history = self.history[:6]
            self.send("history", self.history)

        def _on_worker(self, etype: str, payload: Any) -> None:
            try:
                if etype == "spotify_status":
                    self.send("toast", {"text": ("Spotify bağlandı · " + payload.get("user", "")) if payload.get("ok") else "Spotify bağlanamadı: " + payload.get("error", "")})
                    self.send_connections()
                    return
                if etype in ("search_results", "search_played"):
                    self.send(etype, payload)
                    how = payload.get("how")
                    if etype == "search_played" and how != "error":
                        msg = {"direct": "Çalıyor", "ytmusic": "YouTube Music'te açılıyor", "apple": "Apple Music'te açılıyor"}.get(how, "Spotify'da açılıyor")
                        self.send("toast", {"text": f"{msg} · {payload.get('title', '')}"})
                    return
                if etype == "track":
                    self._remember_track(payload)
                    self.has_media = True
                    self.track = payload
                    self.lyrics = None
                    self.lyrics_loading = True
                    self.song_key = song_key(payload["title"], payload["artist"])
                    self.offset = 0
                    self.sync_state = {k: payload[k] for k in ("position", "playing", "rate", "duration")}
                    if not self.selftest:
                        self.lyric_engine.request(payload["title"], payload["artist"], payload.get("album", ""), payload.get("duration", 0))
                    self.send("track", payload)
                elif etype == "cover":
                    self.cover = payload
                    self.send("cover", payload)
                elif etype == "sync":
                    self.sync_state = {k: payload[k] for k in ("position", "playing", "rate", "duration")}
                    if self.track is not None:
                        old = self.track.get("duration", 0)
                        self.track["duration"] = payload["duration"]
                        if old <= 0 < payload["duration"] and (self.lyrics is None or self.lyrics.get("kind") == "none"):
                            self.lyric_engine.request(self.track["title"], self.track["artist"], self.track.get("album", ""), payload["duration"])
                    self.send("sync", payload)
                elif etype == "none":
                    self.has_media = False
                    self.track = None
                    self.lyrics = None
                    self.lyrics_loading = False
                    self.song_key = ""
                    self.offset = 0
                    self.send("none", {})
                elif etype == "repeat":
                    label = {"off": "kapalı", "track": "parça", "list": "liste"}.get(payload.get("mode"), "")
                    self.send("toast", {"text": f"Tekrar: {label}" if payload.get("ok") else "Bu uygulama tekrar modunu desteklemiyor"})
                elif etype == "lyrics_loading":
                    if payload.get("key") == self.song_key:
                        self.lyrics_loading = True
                        self.send("lyrics_loading", payload)
                elif etype == "lyrics":
                    if payload.get("key") == self.song_key:
                        self.lyrics = payload
                        self.lyrics_loading = False
                        self.offset = int(payload.get("offset", 0))
                        self.send("lyrics", payload)
            except Exception:
                log.exception("worker olayi islenemedi: %s", etype)

        # ------------------------------------------------------------ pencere yerlesimi
        def effective_role(self, screen: Any, is_primary: bool) -> str:
            base = self.cfg.monitor_role(screen.name(), is_primary)
            if self.screensaver:
                if base == "off":
                    return "off"
                return base if base in FULL_KIND or base == "secondary" else "fullscreen"
            return self.override.get(screen.name()) or base

        def relayout(self) -> None:
            log.info("[LAYOUT] relayout (screensaver=%s, game=%s)", self.screensaver, self.game_on)
            primary = QGuiApplication.primaryScreen()
            layout: dict[str, tuple[Any, str]] = {}
            for i, sc in enumerate(QGuiApplication.screens()):
                role = self.effective_role(sc, sc is primary)
                if role != "off":
                    layout[self.wm.screen_id(i)] = (sc, role)
            self.roles = self.wm.apply_layout(layout)
            self._island_reset()
            if self.game_on:
                self.wm.suspend_all()
            self._sync_escape_hotkey()
            self.send("roles", self.roles)
            self.send("monitors", self.monitors_info())
            self._refresh_tray_tooltip()

        def _sync_escape_hotkey(self) -> None:
            need = any(r in FULL_KIND for r in self.roles.values())
            if need and not self.hotkeys.is_registered("esc"):
                self.hotkeys.register("esc", 0, hk.VK["ESC"], self.escape_fullscreen)
            elif not need and self.hotkeys.is_registered("esc"):
                self.hotkeys.unregister("esc")

        # ------------------------------------------------------------ eylemler
        def _primary(self) -> Any:
            return QGuiApplication.primaryScreen()

        def _broadcast_settings(self) -> None:
            self.send("settings", self.cfg.all())

        def toggle_stage_overlay(self) -> None:
            """Ctrl+Alt+L: ana monitor tam ekran (secili mod) <-> overlay."""
            sc = self._primary()
            if sc is None:
                return
            self.screensaver = False
            cur = self.effective_role(sc, True)
            self.override[sc.name()] = "overlay" if cur in FULL_KIND else "fullscreen"
            self.relayout()

        def toggle_amoled(self) -> None:
            sc = self._primary()
            if sc is None:
                return
            self.screensaver = False
            cur = self.effective_role(sc, True)
            mode = self.cfg.get("fullscreen_mode")
            if cur in FULL_KIND and (cur == "amoled" or (cur == "fullscreen" and mode == "amoled")):
                self.override[sc.name()] = "overlay"
                self.cfg.set("fullscreen_mode", self._prev_mode if self._prev_mode != "amoled" else "stack")
            else:
                if mode != "amoled":
                    self._prev_mode = mode
                self.cfg.set("fullscreen_mode", "amoled")
                self.override[sc.name()] = "fullscreen"
            self.relayout()
            self._broadcast_settings()

        def set_full_mode(self, mode: str, wid: Optional[str] = None) -> None:
            """Dock / tepsi mod secimi. Monitor senkronu aciksa genel mod, kapaliysa yalnizca o monitor."""
            screens = QGuiApplication.screens()
            if mode == "overlay":
                idx = int(wid[1:]) if wid and wid.startswith("m") and wid[1:].isdigit() else -1
                sc = screens[idx] if 0 <= idx < len(screens) else self._primary()
                if sc is not None:
                    self.screensaver = False
                    self.override[sc.name()] = "overlay"
                    drawer = self.wm.drawer_wid()
                    self.relayout()
                    if drawer and drawer in self.wm.window_ids():
                        self.open_drawer_on(drawer)
                return
            if mode not in FULL_MODES:
                return
            target = None
            if wid and wid.startswith("m") and wid[1:].isdigit() and int(wid[1:]) < len(screens):
                target = screens[int(wid[1:])]
            if self.cfg.get("monitor_sync", True) or target is None:
                self.cfg.set("fullscreen_mode", mode)
                if target is not None and self.effective_role(target, target is self._primary()) in FULL_MODES:
                    self.override[target.name()] = "fullscreen"
                elif target is None:
                    sc = self._primary()
                    # overlay'den ya da Ctrl+Alt+M'nin koydugu acik sahne rolunden genel moda don
                    if sc is not None and self.effective_role(sc, True) != "fullscreen":
                        self.override[sc.name()] = "fullscreen"
            else:
                self.override[target.name()] = mode
            self.screensaver = False
            drawer = self.wm.drawer_wid()
            self.relayout()
            if drawer and drawer in self.wm.window_ids():
                self.open_drawer_on(drawer)
            self._broadcast_settings()

        def escape_fullscreen(self) -> None:
            primary = self._primary()
            changed = self.screensaver
            self.screensaver = False
            for sc in QGuiApplication.screens():
                if self.effective_role(sc, sc is primary) in FULL_KIND:
                    self.override[sc.name()] = "overlay"
                    changed = True
            if changed:
                self.relayout()

        def current_scene(self) -> str:
            """Ana monitorde su an gosterilen tam ekran sahne (yoksa genel mod)."""
            sc = self._primary()
            role = self.effective_role(sc, True) if sc is not None else "fullscreen"
            return role if role in FULL_MODES else self.cfg.get("fullscreen_mode", "stack")

        def cycle_scene(self) -> None:
            """Ctrl+Alt+M: favori sahneler arasinda ileri gec, 1.5 sn'lik sahne adi gostergesi cikar."""
            favs = [f for f in self.cfg.get("favorite_scenes", DEFAULT_FAVORITES) if f in FULL_MODES]
            if not favs:
                favs = list(DEFAULT_FAVORITES)
            cur = self.current_scene()
            nxt = favs[(favs.index(cur) + 1) % len(favs)] if cur in favs else favs[0]
            sc = self._primary()
            self.screensaver = False
            self.cfg.set("fullscreen_mode", nxt)
            if sc is not None:
                self.override[sc.name()] = nxt  # acik rol atamasi (monitor_roles) olsa bile bu sahneyi goster
            drawer = self.wm.drawer_wid()
            self.relayout()
            if drawer and drawer in self.wm.window_ids():
                self.open_drawer_on(drawer)
            self._broadcast_settings()
            self.send("scene_toast", {"text": MODE_LABELS.get(nxt, nxt), "mode": nxt})

        def toggle_border(self) -> None:
            value = not self.cfg.get("border_enabled", True)
            self.cfg.set("border_enabled", value)
            self._broadcast_settings()
            self.send("toast", {"text": "Kenar çerçevesi " + ("açık" if value else "kapalı")})

        def toggle_drawer(self) -> None:
            current = self.wm.drawer_wid()
            if current:
                self.wm.set_drawer(None)
                self.send("drawer", {"wid": current, "open": False})
                return
            target = self.wm.pick_drawer_target()
            if target is None:
                self.override[self._primary().name()] = "overlay"
                self.relayout()
                target = self.wm.pick_drawer_target()
            if target is None:
                return
            self.wm.set_drawer(target)
            self.send("drawer", {"wid": target, "open": True})

        def open_drawer_on(self, wid: str) -> None:
            if wid in self.wm.window_ids():
                self.wm.set_drawer(wid)
                self.send("drawer", {"wid": wid, "open": True})

        # ------------------------------------------------------------ Baglantilar
        def send_connections(self) -> None:
            a = self.sp_auth
            a.client_id = str(self.cfg.get("spotify_client_id", ""))
            try:
                import ytmusicapi  # noqa: F401
                yt = True
            except ImportError:
                yt = False
            self.send("connections", {"spotify": {"connected": a.connected, "user": a.user, "product": a._d.get("product", ""),
                                                  "hasClientId": bool(a.client_id), "redirect": "http://127.0.0.1:8765/callback"},
                                      "ytmusic": {"available": yt}, "apple": {"available": True}})

        def spotify_connect(self) -> None:
            import threading
            self.sp_auth.client_id = str(self.cfg.get("spotify_client_id", ""))
            if not self.sp_auth.client_id:
                self.send("toast", {"text": "Önce Spotify Client ID'ni gir"}); return
            self.send("toast", {"text": "Tarayıcıda Spotify izin sayfası açılıyor…"})

            def run() -> None:
                try:
                    user = self.sp_auth.login()
                    self._post.emit("spotify_status", {"ok": True, "user": user})
                except Exception as exc:
                    log.warning("Spotify baglantisi basarisiz: %s", exc)
                    self._post.emit("spotify_status", {"ok": False, "error": str(exc)[:120]})
            threading.Thread(target=run, name="spotify-login", daemon=True).start()

        def wrong_lyrics(self) -> None:
            """Ctrl+Alt+W / panel: bu soz surumu yanlis -> reddet ve bir sonraki en guvenilir surumu getir."""
            t = self.track
            if not t or not self.song_key:
                return
            rid = (self.lyrics or {}).get("rid") or (self.lyrics or {}).get("source") or "unknown"
            log.info("Kullanici yanlis soz bildirdi: %s (%s)", t.get("title"), rid)
            self.lyrics = None
            self.send("toast", {"text": "Yanlış söz bildirildi · başka sürüm aranıyor…"})
            self.lyric_engine.reject_current(self.song_key, str(rid), t.get("title", ""), t.get("artist", ""), t.get("album", ""), t.get("duration", 0))

        def nudge_offset(self, delta: int) -> None:
            self.set_offset(self.offset + delta, toast=True)

        def set_offset(self, value: int, toast: bool = False) -> None:
            value = max(-2000, min(2000, int(value)))
            self.offset = value
            if self.song_key:
                self.lyric_engine.set_offset(self.song_key, value)
            self.send("offset", {"ms": value, "toast": toast})

        def set_setting(self, key: str, value: Any) -> None:
            if key == "autostart":
                if not self.cfg.set_autostart(bool(value)):
                    self.send("toast", {"text": "Başlangıç ayarı yazılamadı"})
            elif key in VALIDATORS and key not in NON_SETTABLE:
                try:
                    self.cfg.set(key, value, save=False)
                except (ValueError, TypeError):
                    log.warning("Gecersiz ayar: %s=%r", key, value)
                    return
                self._save_timer.start()
                if key == "audio_reactive":
                    self.audio.set_enabled(bool(self.cfg.get(key)))
                elif key == "dynamic_island_enabled":
                    self._island_reset()
                    self._sync_island_timer()
                elif key == "auto_game_mode" and not self.cfg.get(key) and self.game_on:
                    self._exit_game()
                elif key == "search_source":
                    self.search.source = str(self.cfg.get(key))
                elif key == "spotify_client_id":
                    self.sp_auth.client_id = str(self.cfg.get(key))
                    self.send_connections()
                elif key == "lyrics_betterlyrics":
                    self.lyric_engine.better_enabled = bool(self.cfg.get(key))
            else:
                return
            self._broadcast_settings()

        # ------------------------------------------------------------ presetler
        def apply_preset(self, name: str, custom: bool) -> None:
            if custom:
                data = self.cfg.get("custom_presets", {}).get(name)
                target = None
            else:
                data = BUILTIN_PRESETS.get(name)
                target = BUILTIN_TARGET.get(name)
            if not data:
                return
            self.cfg.update(data)
            self.audio.set_enabled(bool(self.cfg.get("audio_reactive", True)))
            drawer = self.wm.drawer_wid()
            sc = self._primary()
            if target and target.startswith("dual:") and sc is not None:
                first, second = target[5:].split(",")
                self.screensaver = False
                self.override[sc.name()] = first
                others = [x for x in QGuiApplication.screens() if x is not sc]
                if others:
                    self.override[others[0].name()] = second
                else:
                    self.send("toast", {"text": "Tek monitör: ikinci sahne için monitör yok"})
                self.relayout()
                if drawer and drawer in self.wm.window_ids():
                    self.open_drawer_on(drawer)
            elif target and sc is not None:
                self.screensaver = False
                self.override[sc.name()] = target
                self.relayout()
                if drawer and drawer in self.wm.window_ids():
                    self.open_drawer_on(drawer)
            self._broadcast_settings()
            self.send("toast", {"text": "Profil uygulandı: " + (name if custom else PRESET_LABELS.get(name, name))})

        def save_preset(self, name: str) -> None:
            name = name.strip()[:32]
            if not name:
                return
            presets = self.cfg.get("custom_presets", {})
            current = self.cfg.all()
            presets[name] = {k: current[k] for k in PRESET_KEYS}
            self.cfg.set("custom_presets", presets)
            self._broadcast_settings()
            self.send("toast", {"text": f"Profil kaydedildi: {name}"})

        def delete_preset(self, name: str) -> None:
            presets = self.cfg.get("custom_presets", {})
            if presets.pop(name, None) is not None:
                self.cfg.set("custom_presets", presets)
                self._broadcast_settings()

        def handle_command(self, name: str, data: dict[str, Any]) -> None:
            try:
                if name == "play_pause":
                    self.media.media_play_pause()
                elif name == "next":
                    self.media.media_next()
                elif name == "prev":
                    self.media.media_previous()
                elif name == "repeat":
                    self.media.media_repeat()
                elif name == "seek":
                    self.media.command("seek", float(data.get("sec", 0)))
                elif name == "set_setting":
                    self.set_setting(str(data.get("key")), data.get("value"))
                elif name == "set_monitor_role":
                    drawer = self.wm.drawer_wid()
                    for sc in QGuiApplication.screens():
                        if sc.name() == data.get("name"):
                            self.cfg.set_monitor_role(sc.name(), str(data.get("role")))
                            self.override.pop(sc.name(), None)
                    self.relayout()
                    if drawer and drawer in self.wm.window_ids():
                        self.open_drawer_on(drawer)
                elif name == "set_mode":
                    self.set_full_mode(str(data.get("mode")), data.get("wid"))
                elif name == "apply_preset":
                    self.apply_preset(str(data.get("name")), bool(data.get("custom")))
                elif name == "save_preset":
                    self.save_preset(str(data.get("name", "")))
                elif name == "delete_preset":
                    self.delete_preset(str(data.get("name", "")))
                elif name == "offset_set":
                    self.set_offset(int(data.get("ms", 0)))
                elif name == "search":
                    self.search.spotify.configure(str(self.cfg.get("spotify_client_id", "")), str(self.cfg.get("spotify_client_secret", "")))
                    if data.get("source") in ("spotify", "ytmusic", "apple"):
                        self.search.source = str(data["source"])
                    self.search.search(str(data.get("q", ""))[:120])
                elif name == "spotify_connect":
                    self.spotify_connect()
                elif name == "spotify_disconnect":
                    self.sp_auth.disconnect()
                    self.send_connections()
                elif name == "connections":
                    self.send_connections()
                elif name == "search_play":
                    self.search.play(int(data.get("idx", -1)))
                elif name == "wrong_lyrics":
                    self.wrong_lyrics()
                elif name == "offset_delta":
                    self.nudge_offset(int(data.get("ms", 0)))
                elif name == "open_drawer":
                    self.open_drawer_on(str(data.get("wid")))
                elif name == "drawer_closed":
                    wid = self.wm.drawer_wid()
                    self.wm.set_drawer(None)
                    if wid:
                        self.send("drawer", {"wid": wid, "open": False})
                elif name == "escape":
                    self.escape_fullscreen()
                elif name == "toggle_stage":
                    self.toggle_stage_overlay()
                elif name == "toggle_border":
                    self.toggle_border()
                elif name == "island_rect":
                    wid = str(data.get("wid"))
                    self.island_rects[wid] = (float(data.get("x", 0)), float(data.get("y", 0)), float(data.get("w", 0)), float(data.get("h", 0)))
                elif name == "toggle_island":
                    self.toggle_island()
                elif name == "toggle_game_mode":
                    self.toggle_game_mode()
                elif name == "cycle_scene":
                    self.cycle_scene()
                elif name == "quit":
                    self.quit()
                elif name == "ui_log":
                    log.info("[ui] %s", data.get("msg"))
            except Exception:
                log.exception("komut islenemedi: %s", name)

        # ------------------------------------------------------------ kisayollar
        def _register_hotkeys(self) -> None:
            ca = hk.MOD_CONTROL | hk.MOD_ALT
            self.hotkeys.register("stage_overlay", ca, hk.VK["L"], self.toggle_stage_overlay)
            self.hotkeys.register("amoled", ca, hk.VK["A"], self.toggle_amoled)
            self.hotkeys.register("border", ca, hk.VK["B"], self.toggle_border)
            self.hotkeys.register("settings", ca, hk.VK["S"], self.toggle_drawer)
            self.hotkeys.register("scene_cycle", ca, hk.VK["M"], self.cycle_scene)
            self.hotkeys.register("island", ca, hk.VK["D"], self.toggle_island)
            self.hotkeys.register("game_mode", ca, hk.VK["G"], self.toggle_game_mode)
            self.hotkeys.register("wrong_lyrics", ca, hk.VK["W"], self.wrong_lyrics)
            self.hotkeys.register("offset_minus", ca, hk.VK["LEFT"], lambda: self.nudge_offset(-50), repeat=True)
            self.hotkeys.register("offset_plus", ca, hk.VK["RIGHT"], lambda: self.nudge_offset(50), repeat=True)

        # ------------------------------------------------------------ bosta / ekran koruyucu
        # ------------------------------------------------------------ Dynamic Island (Ctrl+Alt+D)
        def toggle_island(self) -> None:
            value = not self.cfg.get("dynamic_island_enabled", False)
            self.cfg.set("dynamic_island_enabled", value)
            self._island_reset()
            self._sync_island_timer()
            self._broadcast_settings()
            self.send("toast", {"text": "Dynamic Island " + ("açık" if value else "kapalı")})

        def _sync_island_timer(self) -> None:
            on = bool(self.cfg.get("dynamic_island_enabled", False)) and not self.game_on
            if on and not self.island_timer.isActive():
                self.island_timer.start()
            elif not on and self.island_timer.isActive():
                self.island_timer.stop()

        def _island_reset(self) -> None:
            for wid in list(self.island_open):
                win = self.wm.get(wid)
                if win is not None:
                    win.set_island_hover(False)
                self.send("island", {"wid": wid, "open": False})
            self.island_open.clear()
            self.island_leave.clear()

        def _island_tick(self) -> None:
            """50 ms: seffaf overlay DOM hover alamaz; imlec konumu kapsul hitbox'i ile karsilastirilir."""
            if self.wm.drawer_wid() or self.game_on:
                return
            pos = QCursor.pos()
            now = time.monotonic()
            for wid, (x, y, w, h) in list(self.island_rects.items()):
                win = self.wm.get(wid)
                if win is None or win.kind != "overlay" or not win.isVisible() or w <= 0:
                    continue
                g = win.geometry()
                pad = 10.0
                inside = QRectF(g.x() + x - pad, g.y() + y - pad, w + 2 * pad, h + 2 * pad).contains(QPoint(pos.x(), pos.y()))
                is_open = self.island_open.get(wid, False)
                if inside:
                    self.island_leave.pop(wid, None)
                    if not is_open:
                        self.island_open[wid] = True
                        win.set_island_hover(True)
                        self.send("island", {"wid": wid, "open": True})
                elif is_open:
                    left = self.island_leave.setdefault(wid, now)
                    if now - left >= 0.25:        # 250 ms debounce: kenarda titreme yok
                        self.island_open[wid] = False
                        self.island_leave.pop(wid, None)
                        win.set_island_hover(False)
                        self.send("island", {"wid": wid, "open": False})

        # ------------------------------------------------------------ Auto Game Mode (Ctrl+Alt+G)
        def toggle_game_mode(self) -> None:
            value = not self.cfg.get("auto_game_mode", True)
            self.cfg.set("auto_game_mode", value)
            if not value and self.game_on:
                self._exit_game()
            self._broadcast_settings()
            self.send("toast", {"text": "Auto Game Mode " + ("açık" if value else "kapalı")})

        def _game_tick(self) -> None:
            if not self.cfg.get("auto_game_mode", True):
                return
            own = {w.hwnd() for w in self.wm.windows()}
            active, why = game_mode.game_active(own)
            # 2 sn kararlilik (debounce): durum en az 2 sn ayni kalmadan gecis yok -> gidip gelme biter
            now = time.monotonic()
            if active != self._game_cand:
                self._game_cand = active
                self._game_cand_since = now
                self._game_cand_why = why
                return
            if now - self._game_cand_since < 2.0:
                return
            if active and not self.game_on:
                self._enter_game(self._game_cand_why or why)
            elif not active and self.game_on:
                self._exit_game()

        def _enter_game(self, why: str) -> None:
            log.info("[SLEEP] reason=game_mode (%s) -> overlay gizlendi, DSP duraklatildi", why)
            self.game_on = True
            self._island_reset()
            self._sync_island_timer()
            self.send("game", {"on": True})   # JS: rAF dongusu + WebGL 0 FPS
            self.wm.suspend_all()
            self.audio.set_paused(True)

        def _exit_game(self) -> None:
            log.info("[WAKE] reason=game_mode_end -> devam")
            self.game_on = False
            self.send("game", {"on": False})
            self.audio.set_paused(False)
            self.wm.resume_all()
            self._sync_island_timer()
            if self.has_media:
                self.send("sync", {**self.media.snapshot(), "reason": "resume"})

        def _check_idle(self) -> None:
            if self.game_on:
                return
            # Dynamic Island acikken muzik calarken ekran koruyucuya/uykuya gecme
            if self.cfg.get("dynamic_island_enabled") and self.media.clock.playing and not self.screensaver:
                return
            minutes = int(self.cfg.get("idle_minutes", 0))
            idle = idle_seconds()
            if self.screensaver:
                if idle < 1.5:
                    self.screensaver = False
                    self.relayout()
                return
            if minutes > 0 and idle >= minutes * 60:
                primary = self._primary()
                if any(self.cfg.monitor_role(s.name(), s is primary) != "off" for s in QGuiApplication.screens()):
                    log.info("[SLEEP] reason=idle %.0fs >= %d dk -> ekran koruyucu", idle, minutes)
                    self.screensaver = True
                    self.relayout()

        # ------------------------------------------------------------ tepsi
        def _make_icon(self) -> QIcon:
            pm = QPixmap(64, 64)
            pm.fill(Qt.GlobalColor.transparent)
            p = QPainter(pm)
            p.setRenderHint(QPainter.RenderHint.Antialiasing)
            p.setBrush(QBrush(QColor("#E4572E")))
            p.setPen(Qt.PenStyle.NoPen)
            p.drawRoundedRect(QRectF(4, 4, 56, 56), 16, 16)
            p.setPen(QColor("#FFFFFF"))
            font = QFont("Segoe UI", 30)
            font.setBold(True)
            p.setFont(font)
            p.drawText(QRectF(4, 4, 56, 56), int(Qt.AlignmentFlag.AlignCenter), "L")
            p.end()
            return QIcon(pm)

        def _build_tray(self) -> None:
            if not QSystemTrayIcon.isSystemTrayAvailable():
                log.warning("Sistem tepsisi yok")
                return
            self.tray = QSystemTrayIcon(self._make_icon(), self.app)
            self.menu = QMenu()
            self.menu.aboutToShow.connect(self._rebuild_menu)
            self.tray.setContextMenu(self.menu)
            self.tray.activated.connect(self._on_tray)
            self._rebuild_menu()
            self.tray.show()
            self._refresh_tray_tooltip()

        def _on_tray(self, reason: Any) -> None:
            if reason == QSystemTrayIcon.ActivationReason.DoubleClick:
                self.toggle_stage_overlay()

        def _refresh_tray_tooltip(self) -> None:
            if self.tray is not None:
                self.tray.setToolTip("LuneWin · Ctrl+Alt+L Tam Ekran/Overlay · Ctrl+Alt+S Ayarlar")

        def _rebuild_menu(self) -> None:
            menu = self.menu
            if menu is None:
                return
            menu.clear()
            menu.addAction("Tam Ekran ↔ Overlay\tCtrl+Alt+L", self.toggle_stage_overlay)
            menu.addAction("Pure AMOLED\tCtrl+Alt+A", self.toggle_amoled)
            menu.addAction("Sonraki Sahne\tCtrl+Alt+M", self.cycle_scene)
            isl = menu.addAction("Dynamic Island\tCtrl+Alt+D", self.toggle_island)
            isl.setCheckable(True); isl.setChecked(bool(self.cfg.get("dynamic_island_enabled", False)))
            gm = menu.addAction("Auto Game Mode\tCtrl+Alt+G", self.toggle_game_mode)
            gm.setCheckable(True); gm.setChecked(bool(self.cfg.get("auto_game_mode", True)))
            modes = menu.addMenu("Sahne Modu")
            mgroup = QActionGroup(modes)
            for key, label in MODE_LABELS.items():
                act = modes.addAction(label)
                act.setCheckable(True)
                act.setChecked(self.cfg.get("fullscreen_mode") == key)
                mgroup.addAction(act)
                act.triggered.connect(lambda _c=False, m=key: self.set_full_mode(m))
            border = menu.addAction("Kenar Çerçevesi\tCtrl+Alt+B", self.toggle_border)
            border.setCheckable(True)
            border.setChecked(bool(self.cfg.get("border_enabled", True)))
            menu.addAction("Ayarlar\tCtrl+Alt+S", self.toggle_drawer)
            menu.addSeparator()
            mon = menu.addMenu("Monitörler")
            primary = self._primary()
            for i, sc in enumerate(QGuiApplication.screens()):
                sub = mon.addMenu(f"Monitör {i + 1} ({sc.geometry().width()}×{sc.geometry().height()})")
                group = QActionGroup(sub)
                current = self.cfg.monitor_role(sc.name(), sc is primary)
                for role in ROLE_LABELS:
                    act = sub.addAction(ROLE_LABELS[role])
                    act.setCheckable(True)
                    act.setChecked(role == current)
                    group.addAction(act)
                    act.triggered.connect(lambda _c=False, n=sc.name(), r=role: self.handle_command("set_monitor_role", {"name": n, "role": r}))
            audio = menu.addAction("Ses Tepkisi (WASAPI)")
            audio.setCheckable(True)
            audio.setChecked(bool(self.cfg.get("audio_reactive", True)))
            audio.triggered.connect(lambda checked: self.set_setting("audio_reactive", bool(checked)))
            off = menu.addMenu("Söz Ofseti")
            off.addAction("+100 ms (Ctrl+Alt+→)", lambda: self.nudge_offset(100))
            off.addAction("−100 ms (Ctrl+Alt+←)", lambda: self.nudge_offset(-100))
            off.addAction("Sıfırla", lambda: self.set_offset(0, toast=True))
            auto = menu.addAction("Windows ile Başlat")
            auto.setCheckable(True)
            auto.setChecked(bool(self.cfg.get("autostart", False)))
            auto.triggered.connect(lambda checked: self.set_setting("autostart", bool(checked)))
            menu.addSeparator()
            menu.addAction("Çıkış", self.quit)

        # ------------------------------------------------------------ selftest
        def _selftest_inject(self) -> None:
            import io as _io
            from PIL import Image as _Image, ImageDraw as _Draw
            from core import color_engine as _ce

            def cover(c1: tuple, c2: tuple) -> dict:
                im = _Image.new("RGB", (480, 480), c1)
                d = _Draw.Draw(im)
                for r in range(240, 0, -6):
                    t = r / 240
                    d.ellipse([240 - r, 200 - r, 240 + r, 200 + r], fill=tuple(int(a * t + b * (1 - t)) for a, b in zip(c1, c2)))
                buf = _io.BytesIO(); im.save(buf, "PNG")
                uri, pal = _ce.process_cover(buf.getvalue())
                return {"hash": None, "data": uri, "palette": pal}

            hist = [("Midnight City", "M83", cover((40, 20, 90), (250, 90, 160))), ("Blinding Lights", "The Weeknd", cover((120, 0, 10), (255, 80, 40))),
                    ("Gece Yarısı", "Duman", cover((10, 60, 80), (60, 200, 220)))]
            for title, artist, cv in hist:
                self._on_worker("track", {"title": title, "artist": artist, "album": "", "duration": 200.0, "position": 0.0, "playing": True, "rate": 1.0, "app": "Spotify"})
                self._on_worker("cover", cv)
            self._on_worker("track", {"title": "One More Hour", "artist": "Tame Impala", "album": "The Slow Rush", "duration": 180.0,
                                       "position": 7.0, "playing": True, "rate": 1.0, "app": "Spotify"})
            self.media.clock.reset(7.0, True)
            self.media._duration = 180.0
            self._on_worker("cover", cover((150, 40, 20), (255, 170, 60)))
            texts = ["I never thought I'd find a love like this", "Gece boyunca yıldızlar şahit oldu bize", "As long as I can",
                     "Hold on to the feeling, never let it go", "Şehrin ışıkları sönerken bile buradayım", "We were young and wild and free",
                     "Kalbim seninle atıyor her saniye", "Running through the endless night", "Forever", "And the stars will guide us home",
                     "", "One more hour, one more hour"] * 3
            lines = [{"t": i * 3600, "text": tx, "words": None} for i, tx in enumerate(texts)]
            lines[3]["words"] = [{"t": 10800 + j * 420, "text": w + " "} for j, w in enumerate(texts[3].split())]
            self._on_worker("lyrics", {"key": self.song_key, "kind": "synced", "lines": lines, "plain": "", "offset": 0, "source": "selftest"})
            sm, ss = self.set_full_mode, self.set_setting
            # richsync satiri (TTML benzeri: kelime bitisleri dahil)
            lines[4]["words"] = [{"t": 14400 + j * 500, "e": 14400 + j * 500 + 380, "text": w + " "} for j, w in enumerate(texts[4].split())]
            plan = [("stack", None), ("center", None), ("editorial", None), ("amoled", None), ("spectrum", None),
                    ("spectrum", ("spectrum_style", "halo")), ("spectrum", ("spectrum_style", "aurora")), ("spectrum", ("spectrum_style", "blocks")),
                    ("ripple", None), ("ripple", ("edge_glow", True)),
                    ("constellation", ("constellation_style", "network")), ("constellation", ("constellation_style", "dotted")),
                    ("constellation", ("constellation_style", "trajectory")),
                    ("highlighter", None), ("book", ("book_style", "page")), ("book", ("book_style", "poster")),
                    ("book", ("book_style", "trail")), ("book", ("book_style", "focus3d")), ("skin", ("skin_style", "vinyl")),
                    ("skin", ("skin_style", "coverflow"))]
            steps: list = []
            t = 400
            for scene, setting in plan:
                label = scene + ("_" + str(setting[1]) if setting else "")
                steps.append((t, lambda sc=scene, st=setting: (st and ss(*st), sm(sc))))
                steps.append((t + 3200, lambda lb=label: self._selftest_snap(lb)))
                t += 3500
            steps += [(t, self.escape_fullscreen), (t + 100, lambda: ss("overlay_style", "capsule")), (t + 1500, lambda: self._selftest_snap("overlay_capsule")),
                      (t + 1600, lambda: ss("overlay_style", "spectrum")), (t + 3300, lambda: self._selftest_snap("overlay_spectrum")),
                      (t + 3400, lambda: ss("overlay_style", "capsule")), (t + 3500, lambda: sm("spectrum")), (t + 3700, self.toggle_drawer),
                      (t + 5000, lambda: self._selftest_snap("panel")), (t + 5100, self.toggle_drawer),
                      (t + 5200, lambda: self.apply_preset("nova_dual", False)), (t + 6600, lambda: self._selftest_snap("preset_nova")),
                      (t + 6700, self.cycle_scene), (t + 7600, lambda: self._selftest_snap("cycle")),
                      (t + 7700, lambda: ss("sweep_style", "pop")), (t + 7800, lambda: sm("stack")), (t + 9300, lambda: self._selftest_snap("stack_pop")),
                      # Game Mode: JS rAF + WebGL 0 FPS olmali
                      (t + 9400, lambda: self.send("game", {"on": True})), (t + 10400, lambda: self._selftest_snap("game_on_a")),
                      (t + 12400, lambda: self._selftest_snap("game_on_b")), (t + 12500, lambda: self.send("game", {"on": False})),
                      (t + 14000, lambda: self._selftest_snap("game_off"))]
            for delay, fn in steps:
                QTimer.singleShot(delay, fn)

        def _selftest_snap(self, label: str) -> None:
            shots = Path(os.environ.get("LUNEWIN_SHOTS", "/tmp/shots"))
            shots.mkdir(parents=True, exist_ok=True)
            for w in list(self.wm._windows.values()):
                try:
                    w.grab().save(str(shots / f"{label}_{w.wid}.png"))
                except Exception:
                    log.exception("ekran goruntusu alinamadi")
                w.page().runJavaScript("(()=>{try{return JSON.stringify(window.__lune ? window.__lune.debug() : null)}catch(e){return 'ERR '+e+' '+e.stack}})()",
                                       lambda value, lb=label, wid=w.wid: print(f"SELFTEST {lb} {wid}: {value}"))

        def _selftest_finish(self) -> None:
            errs = LunePage.console_errors
            print("SELFTEST js_errors:", len(errs))
            for e in errs[:10]:
                print("  ", e)
            try:
                from core.audio_reactive import benchmark
                print("SELFTEST dsp_bench:", benchmark(1200))
            except Exception as exc:  # pragma: no cover
                print("SELFTEST dsp_bench hata:", exc)
            print("SELFTEST audio_mode:", self.audio.mode, "has_media:", self.has_media, "roles:", self.roles)
            self.app.exit(1 if errs else 0)

    return LuneController


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="LuneWin")
    parser.add_argument("--debug", action="store_true")
    parser.add_argument("--selftest", type=float, default=0.0, help="N saniye calis, dahili kontrolleri yap, cik")
    args, qt_args = parser.parse_known_args(argv[1:])
    setup_logging(args.debug or args.selftest > 0)
    log = logging.getLogger("lunewin")
    if args.selftest and sys.platform != "win32":
        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    configure_chromium(args.selftest > 0)

    try:
        from PySide6.QtCore import QLockFile, QCoreApplication
        from PySide6.QtGui import QGuiApplication
        from PySide6.QtWidgets import QApplication, QMessageBox
        import PySide6.QtWebEngineWidgets  # noqa: F401  (qrc kaynaklari + motoru yukler)
    except ImportError as exc:
        log.critical("PySide6/QtWebEngine yuklenemedi: %s", exc)
        sys.stderr.write("PySide6 (QtWebEngine dahil) kurulu degil. 'pip install -r requirements.txt' calistirin.\n")
        return 2

    from PySide6.QtCore import Qt
    QGuiApplication.setHighDpiScaleFactorRoundingPolicy(Qt.HighDpiScaleFactorRoundingPolicy.PassThrough)
    QCoreApplication.setAttribute(Qt.ApplicationAttribute.AA_ShareOpenGLContexts, True)
    app = QApplication([argv[0], *qt_args])
    app.setApplicationName("LuneWin")
    app.setQuitOnLastWindowClosed(False)

    lock = QLockFile(str(APP_DIR / "lunewin.lock"))
    lock.setStaleLockTime(0)
    if not lock.tryLock(100):
        log.warning("LuneWin zaten calisiyor")
        if args.selftest == 0:
            QMessageBox.information(None, "LuneWin", "LuneWin zaten calisiyor (sistem tepsisine bakin).")
        return 0

    LuneController = build_controller_classes()
    controller = LuneController(app, ConfigManager(), CACHE_PATH, BASE_DIR / "ui" / "index.html", args.selftest)
    controller.start()
    code = app.exec()
    controller.shutdown()
    from PySide6.QtCore import QEvent
    QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
    lock.unlock()
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv))
