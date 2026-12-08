"""Atomik JSON ayar yonetimi (~/.lunewin/config.json) ve Windows baslangic kaydi (HKCU Run)."""
from __future__ import annotations

import copy
import json
import logging
import os
import re
import sys
import tempfile
import threading
from pathlib import Path
from typing import Any, Callable

log = logging.getLogger("lunewin.config")

APP_DIR = Path(os.environ.get("LUNEWIN_HOME", str(Path.home() / ".lunewin")))
CONFIG_PATH = APP_DIR / "config.json"
CACHE_PATH = APP_DIR / "cache.db"
LOG_PATH = APP_DIR / "lunewin.log"

RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_VALUE = "LuneWin"

CLASSIC_MODES = ("stack", "center", "editorial", "amoled")
STUDIO_SCENES = ("spectrum", "ripple", "constellation", "highlighter", "book", "skin")
FULL_MODES = CLASSIC_MODES + STUDIO_SCENES  # Ultimate Visual Engine v3.0: 4 klasik + 6 studyo sahnesi (+ overlay = 11)
SCENE_LABELS = {
    "stack": "Notification Stack", "center": "Lune Center Player", "editorial": "Lune Editorial Stage", "amoled": "Pure AMOLED",
    "spectrum": "Circular Spectrum Desktop", "ripple": "Editorial Ripple", "constellation": "Constellation Starlight",
    "highlighter": "Highlighter Box", "book": "Book Page & Kinetic Wall", "skin": "Desktop Album Skin & Vinyl",
}
DEFAULT_FAVORITES = ["spectrum", "ripple", "constellation", "highlighter", "book", "skin", "stack"]
ROLES = ("fullscreen", "overlay", "secondary", "off") + FULL_MODES
CORNERS = ("top-left", "top-right", "top-center", "bottom-center", "bottom-left", "bottom-right")
BORDER_STYLES = ("flow", "solid", "dual", "pulse", "off")
ALIASES = {"stage": "editorial", "glass": "skin", "tunnel": "focus3d"}  # eski surum degerleri

DEFAULTS: dict[str, Any] = {
    "fullscreen_mode": "stack",
    "border_enabled": True,
    "border_style": "flow",
    "border_animate": True,
    "border_speed": 1.0,
    "border_width": 3,
    "border_glow": 0.6,
    "border_radius": 18,
    "border_audio": 0.5,
    "border_match": True,
    "border_color": "#E4572E",
    "bg_style": "mesh",
    "font": "segoe",
    "lyric_size": 1.0,
    "word_anim": "word",
    "show_clock": True,
    "clock_style": "thin",
    "line_spacing": 1.0,
    "text_align": "left",
    "blur_depth": 1.0,
    "global_offset": 0,
    "overlay_corner": "bottom-right",
    "overlay_style": "capsule",
    "capsule_enabled": True,
    "stack_icon": "glyph",
    # --- v2.0 sahne ayarlari (hepsi geriye uyumlu: eski config.json'da yoksa varsayilan) ---
    "spectrum_sensitivity": 1.0,
    "spectrum_bars": 64,
    "spectrum_rotate": True,
    "constellation_density": 80,
    "constellation_bg": "black",
    "highlighter_color": "yellow",
    "ripple_sensitivity": 1.0,
    "book_style": "page",
    "book_size": 1.0,
    "favorite_scenes": list(DEFAULT_FAVORITES),
    # --- v3.0: Karaoke Sweep Engine + sahne alt stilleri ---
    "sweep_style": "sweep",
    "sweep_glow": 0.6,
    "focus_scenes": True,
    "dynamic_island_enabled": False,  # Ctrl+Alt+D: overlay kapsulu yerine hover ile acilan Dynamic Island
    "auto_game_mode": True,           # Ctrl+Alt+G: tam ekran oyunda gizlen + DSP/animasyon duraklat  # Editorial Ripple + Constellation Network varsayilan olarak Whole-Word Focus
    "spectrum_bg": "ambient",
    # --- v4.0: stüdyo kalitesi ---
    "lyrics_betterlyrics": True,      # Better Lyrics (TTML kelime/hece) -> LRCLIB zinciri
    "bg_engine": "webgl",             # webgl (Kawase blur + domain warp) | css
    "bg_quality": "144",              # 144 | 240 | quality
    "edge_glow": False,               # Ambient Edge Glow (albüm rengiyle nefes alan kenar ışığı)
    "edge_glow_strength": 0.6,
    "spectrum_style": "ring",         # bars | mirror | blocks | ring | halo | waveform | aurora
    "highlighter_style": "inverted",  # inverted (siyah zemin + neon kenar) | classic
    "controls_autohide": True,
    "search_source": "spotify",       # spotify | ytmusic | apple
    "spotify_client_id": "",          # istege bagli: Spotify Web API (yalnizca arama, Client Credentials)
    "spotify_client_secret": "",
    "strict_reveal": True,            # kelimeler yalnizca soylendigi anda gorunur; gelecek satir onizlemesi yok
    "v4_reveal_migrated": False,
    "constellation_style": "network",
    "constellation_box": False,
    "poster_color": "album",
    "skin_style": "vinyl",
    "skin_bg": "fluid",
    "audio_reactive": True,
    "idle_minutes": 5,
    "autostart": False,
    "monitor_roles": {},
    "monitor_sync": True,
    "custom_presets": {},
    "welcome_shown": False,
}

# Presetlere dahil edilen gorsel ayarlar
PRESET_KEYS = (
    "fullscreen_mode", "border_enabled", "border_style", "border_animate", "border_speed", "border_width",
    "border_glow", "border_radius", "border_audio", "border_match", "border_color", "bg_style", "font",
    "lyric_size", "word_anim", "show_clock", "clock_style", "line_spacing", "text_align", "blur_depth",
    "overlay_corner", "overlay_style", "capsule_enabled", "stack_icon",
    "spectrum_sensitivity", "spectrum_bars", "spectrum_rotate", "constellation_density", "constellation_bg",
    "highlighter_color", "ripple_sensitivity", "book_style", "book_size", "sweep_style", "sweep_glow", "focus_scenes",
    "spectrum_bg", "bg_engine", "bg_quality", "edge_glow", "edge_glow_strength", "spectrum_style", "highlighter_style", "constellation_style", "constellation_box", "poster_color", "skin_style", "skin_bg",
)

BUILTIN_PRESETS: dict[str, dict[str, Any]] = {
    "alex_circular": {
        "fullscreen_mode": "spectrum", "spectrum_bg": "ambient", "spectrum_bars": 88, "spectrum_sensitivity": 1.15,
        "spectrum_rotate": True, "border_enabled": True, "border_style": "flow", "border_glow": 0.55, "border_width": 2,
        "border_radius": 18, "border_audio": 0.6, "border_match": True, "sweep_style": "sweep", "sweep_glow": 0.7,
        "font": "segoe",
    },
    "nova_dual": {
        "fullscreen_mode": "ripple", "border_enabled": True, "border_style": "flow", "border_glow": 0.4, "border_width": 2,
        "border_radius": 0, "border_match": True, "sweep_style": "sweep", "sweep_glow": 0.65, "constellation_style": "network",
        "constellation_density": 80, "font": "segoe",
    },
    "lyrilight": {
        "fullscreen_mode": "highlighter", "highlighter_color": "yellow", "border_enabled": False, "sweep_style": "sweep",
        "font": "segoe",
    },
    "voxelwall": {
        "fullscreen_mode": "book", "book_style": "page", "book_size": 1.0, "border_enabled": False, "sweep_style": "sweep",
        "font": "playfair",
    },
    "linerfm": {
        "fullscreen_mode": "skin", "skin_style": "vinyl", "skin_bg": "fluid", "border_enabled": True, "border_style": "solid",
        "border_glow": 0.3, "border_width": 1, "border_radius": 24, "border_match": True, "sweep_style": "sweep",
        "sweep_glow": 0.5, "font": "segoe",
    },
    "verci_stack": {
        "fullscreen_mode": "stack", "border_enabled": True, "border_style": "flow", "border_animate": True,
        "border_speed": 1.0, "border_width": 3, "border_glow": 0.7, "border_radius": 24, "border_match": True,
        "bg_style": "black", "show_clock": True, "clock_style": "thin", "sweep_style": "sweep", "stack_icon": "glyph",
    },
    "amoled": {
        "fullscreen_mode": "amoled", "border_enabled": False, "show_clock": True, "clock_style": "dot",
        "bg_style": "black", "sweep_style": "sweep", "sweep_glow": 0.0,
    },
}
# Preset hangi monitore ne yapar: "fullscreen" = ana monitor tam ekran; "dual:<ana>,<ikinci>" = iki monitore ayri sahne
BUILTIN_TARGET = {"alex_circular": "fullscreen", "nova_dual": "dual:ripple,constellation", "lyrilight": "fullscreen",
                  "voxelwall": "fullscreen", "linerfm": "fullscreen", "verci_stack": "fullscreen", "amoled": "fullscreen"}
PRESET_LABELS = {
    "alex_circular": "Alex Circular Desktop", "nova_dual": "Nova Dual (Editorial + Constellation)",
    "lyrilight": "Lyrilight Highlighter", "voxelwall": "VoxelWall Book Page", "linerfm": "LinerFM Full Skin",
    "verci_stack": "Verci Notification Stack", "amoled": "Pure AMOLED",
}

_HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _num(lo: float, hi: float, cast: Callable[[Any], Any]) -> Callable[[Any], Any]:
    def check(v: Any) -> Any:
        if isinstance(v, bool):
            raise ValueError("sayi bekleniyor")
        return cast(min(max(float(v), lo), hi))
    return check


def _choice(options: tuple[str, ...]) -> Callable[[Any], str]:
    def check(v: Any) -> str:
        v = ALIASES.get(v, v)
        if v not in options:
            raise ValueError(f"gecersiz secenek: {v!r}")
        return str(v)
    return check


def _token(v: Any) -> str:
    """Spotify Client ID / Secret gibi alfanumerik anahtarlar (en fazla 128 karakter)."""
    t = str(v or "").strip()
    if t and not all(c.isalnum() or c in "-_" for c in t):
        raise ValueError("gecersiz anahtar")
    return t[:128]


def _boolean(v: Any) -> bool:
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return bool(v)
    if isinstance(v, str) and v.lower() in ("true", "false", "1", "0"):
        return v.lower() in ("true", "1")
    raise ValueError("bool bekleniyor")


def _hex(v: Any) -> str:
    if not isinstance(v, str) or not _HEX.match(v):
        raise ValueError("#RRGGBB bekleniyor")
    return v.upper()


def _scenes(v: Any) -> list[str]:
    if not isinstance(v, (list, tuple)):
        raise ValueError("liste bekleniyor")
    out: list[str] = []
    for item in v:
        item = ALIASES.get(item, item)
        if item in FULL_MODES and item not in out:
            out.append(str(item))
    return out[:len(FULL_MODES)]


def _roles(v: Any) -> dict[str, str]:
    if not isinstance(v, dict):
        raise ValueError("sozluk bekleniyor")
    out: dict[str, str] = {}
    for k, r in v.items():
        r = ALIASES.get(r, r)
        if r in ROLES:
            out[str(k)] = str(r)
    return out


def clean_preset(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ValueError("sozluk bekleniyor")
    out: dict[str, Any] = {}
    for k, v in data.items():
        if k in PRESET_KEYS:
            try:
                out[k] = VALIDATORS[k](v)
            except (ValueError, TypeError):
                continue
    return out


def _presets(v: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(v, dict):
        raise ValueError("sozluk bekleniyor")
    out: dict[str, dict[str, Any]] = {}
    for name, data in list(v.items())[:24]:
        name = str(name).strip()[:32]
        if name:
            try:
                out[name] = clean_preset(data)
            except ValueError:
                continue
    return out


VALIDATORS: dict[str, Callable[[Any], Any]] = {
    "fullscreen_mode": _choice(FULL_MODES),
    "border_enabled": _boolean,
    "border_style": _choice(BORDER_STYLES),
    "border_animate": _boolean,
    "border_speed": _num(0.2, 3.0, float),
    "border_width": _num(1, 14, int),
    "border_glow": _num(0.0, 1.0, float),
    "border_radius": _num(0, 36, int),
    "border_audio": _num(0.0, 1.0, float),
    "border_match": _boolean,
    "border_color": _hex,
    "bg_style": _choice(("mesh", "ambient", "black")),
    "font": _choice(("segoe", "inter", "playfair", "mono", "condensed", "sf")),
    "lyric_size": _num(0.6, 1.6, float),
    "word_anim": _choice(("word", "line")),
    "show_clock": _boolean,
    "clock_style": _choice(("thin", "dot")),
    "line_spacing": _num(0.8, 2.0, float),
    "text_align": _choice(("left", "center")),
    "blur_depth": _num(0.0, 2.0, float),
    "global_offset": _num(-2000, 2000, int),
    "overlay_corner": _choice(CORNERS),
    "overlay_style": _choice(("capsule", "stack", "spectrum")),
    "capsule_enabled": _boolean,
    "stack_icon": _choice(("glyph", "cover")),
    "spectrum_sensitivity": _num(0.4, 2.5, float),
    "spectrum_bars": _num(24, 96, int),
    "spectrum_rotate": _boolean,
    "constellation_density": _num(30, 160, int),
    "constellation_bg": _choice(("black", "night")),
    "highlighter_color": _choice(("album", "yellow", "orange")),
    "ripple_sensitivity": _num(0.4, 2.5, float),
    "book_style": _choice(("page", "poster", "trail", "focus3d")),
    "book_size": _num(0.7, 1.6, float),
    "sweep_style": _choice(("sweep", "focus", "pop", "fade")),
    "sweep_glow": _num(0.0, 1.0, float),
    "focus_scenes": _boolean,
    "dynamic_island_enabled": _boolean,
    "auto_game_mode": _boolean,
    "spectrum_bg": _choice(("ambient", "black")),
    "constellation_style": _choice(("network", "trajectory", "dotted")),
    "lyrics_betterlyrics": _boolean,
    "bg_engine": _choice(("webgl", "css")),
    "bg_quality": _choice(("144", "240", "quality")),
    "edge_glow": _boolean,
    "edge_glow_strength": _num(0.0, 1.0, float),
    "spectrum_style": _choice(("bars", "mirror", "blocks", "ring", "halo", "waveform", "aurora")),
    "highlighter_style": _choice(("inverted", "classic")),
    "controls_autohide": _boolean,
    "strict_reveal": _boolean,
    "spotify_client_id": _token,
    "search_source": _choice(("spotify", "ytmusic", "apple")),
    "spotify_client_secret": _token,
    "v4_reveal_migrated": _boolean,
    "constellation_box": _boolean,
    "poster_color": _choice(("album", "neon")),
    "skin_style": _choice(("vinyl", "coverflow")),
    "skin_bg": _choice(("fluid", "cover")),
    "favorite_scenes": _scenes,
    "audio_reactive": _boolean,
    "idle_minutes": _num(0, 240, int),
    "autostart": _boolean,
    "monitor_roles": _roles,
    "monitor_sync": _boolean,
    "custom_presets": _presets,
    "welcome_shown": _boolean,
}


class ConfigManager:
    """Thread-safe, atomik yazan ayar yoneticisi."""

    def __init__(self, path: Path = CONFIG_PATH) -> None:
        self._path = Path(path)
        self._lock = threading.RLock()
        self._data: dict[str, Any] = copy.deepcopy(DEFAULTS)
        self._listeners: list[Callable[[str, Any], None]] = []
        self._load()

    # ---------- okuma / yazma ----------
    def _load(self) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
        except OSError:
            log.exception("Ayar klasoru olusturulamadi")
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return
        except (OSError, ValueError):
            log.warning("config.json okunamadi, varsayilanlar kullaniliyor")
            return
        if not isinstance(raw, dict):
            return
        for key, value in raw.items():
            check = VALIDATORS.get(key)
            if check is None:
                continue
            try:
                self._data[key] = check(value)
            except (ValueError, TypeError):
                log.warning("Gecersiz ayar atlandi: %s", key)
        # v4 tek seferlik gecis: global ofset varsayilana (0) doner, strict reveal acilir
        if not self._data.get("v4_reveal_migrated"):
            self._data["global_offset"] = 0
            self._data["strict_reveal"] = True
            self._data["v4_reveal_migrated"] = True

    def save(self) -> None:
        with self._lock:
            payload = json.dumps(self._data, ensure_ascii=False, indent=2)
            try:
                self._path.parent.mkdir(parents=True, exist_ok=True)
                fd, tmp = tempfile.mkstemp(prefix="cfg-", suffix=".tmp", dir=str(self._path.parent))
                try:
                    with os.fdopen(fd, "w", encoding="utf-8") as fh:
                        fh.write(payload)
                        fh.flush()
                        os.fsync(fh.fileno())
                    os.replace(tmp, self._path)
                except BaseException:
                    try:
                        os.unlink(tmp)
                    except OSError:
                        log.debug("gecici dosya silinemedi")
                    raise
            except OSError:
                log.exception("config.json yazilamadi")

    def get(self, key: str, default: Any = None) -> Any:
        with self._lock:
            value = self._data.get(key, default)
            return copy.deepcopy(value)

    def all(self) -> dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._data)

    def set(self, key: str, value: Any, save: bool = True) -> Any:
        check = VALIDATORS.get(key)
        if check is None:
            raise KeyError(key)
        clean = check(value)
        with self._lock:
            changed = self._data.get(key) != clean
            self._data[key] = clean
        if changed:
            if save:
                self.save()
            for fn in list(self._listeners):
                try:
                    fn(key, clean)
                except Exception:
                    log.exception("ayar dinleyicisi hata verdi")
        return clean

    def update(self, values: dict[str, Any], save: bool = True) -> dict[str, Any]:
        """Birden cok ayari tek seferde dogrulayip yazar (presetler icin)."""
        clean: dict[str, Any] = {}
        for key, value in values.items():
            check = VALIDATORS.get(key)
            if check is None:
                continue
            try:
                clean[key] = check(value)
            except (ValueError, TypeError):
                log.warning("Gecersiz preset degeri atlandi: %s", key)
        with self._lock:
            self._data.update(clean)
        if save:
            self.save()
        return clean

    def on_change(self, fn: Callable[[str, Any], None]) -> None:
        self._listeners.append(fn)

    def monitor_role(self, screen_name: str, is_primary: bool) -> str:
        roles = self.get("monitor_roles", {})
        if screen_name in roles:
            return roles[screen_name]
        return "overlay" if is_primary else "off"

    def set_monitor_role(self, screen_name: str, role: str) -> None:
        roles = self.get("monitor_roles", {})
        roles[screen_name] = role
        self.set("monitor_roles", roles)

    # ---------- Windows baslangici ----------
    @staticmethod
    def _launch_command() -> str:
        if getattr(sys, "frozen", False):
            return f'"{sys.executable}"'
        exe = Path(sys.executable)
        pyw = exe.with_name("pythonw.exe")
        runner = pyw if pyw.exists() else exe
        main_py = Path(__file__).resolve().parent.parent / "main.py"
        return f'"{runner}" "{main_py}"'

    @staticmethod
    def is_autostart_enabled() -> bool:
        if sys.platform != "win32":
            return False
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_READ) as key:
                winreg.QueryValueEx(key, RUN_VALUE)
                return True
        except FileNotFoundError:
            return False
        except OSError:
            log.exception("Run anahtari okunamadi")
            return False

    def set_autostart(self, enabled: bool) -> bool:
        ok = True
        if sys.platform == "win32":
            import winreg
            try:
                with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
                    if enabled:
                        winreg.SetValueEx(key, RUN_VALUE, 0, winreg.REG_SZ, self._launch_command())
                    else:
                        try:
                            winreg.DeleteValue(key, RUN_VALUE)
                        except FileNotFoundError:
                            log.debug("Run degeri zaten yok")
            except OSError:
                log.exception("Baslangic kaydi yazilamadi")
                ok = False
        if ok:
            self.set("autostart", enabled)
        return ok
