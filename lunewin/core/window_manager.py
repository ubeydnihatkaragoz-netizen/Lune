"""Win32 tiklama gecirgenligi, coklu monitor pencere yonetimi (QWebEngine)."""
from __future__ import annotations

import ctypes
import logging
import sys
from pathlib import Path
from typing import Any, Optional

from PySide6.QtCore import QObject, QTimer, QUrl, Qt, QFile, QIODevice
from PySide6.QtGui import QColor, QGuiApplication, QScreen
from PySide6.QtWebChannel import QWebChannel
from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile, QWebEngineScript, QWebEngineSettings
from PySide6.QtWebEngineWidgets import QWebEngineView

log = logging.getLogger("lunewin.window")

IS_WIN = sys.platform == "win32"

GWL_EXSTYLE = -20
WS_EX_LAYERED = 0x00080000
WS_EX_TRANSPARENT = 0x00000020
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_NOACTIVATE = 0x08000000
SWP_NOSIZE, SWP_NOMOVE, SWP_NOZORDER, SWP_NOACTIVATE, SWP_FRAMECHANGED = 0x1, 0x2, 0x4, 0x10, 0x20
HWND_TOPMOST = -1
OVERLAY_STYLES = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE

if IS_WIN:
    from ctypes import wintypes
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
    user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                    ctypes.c_int, ctypes.c_int, wintypes.UINT]
    user32.SetWindowPos.restype = wintypes.BOOL
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumChildWindows.argtypes = [wintypes.HWND, WNDENUMPROC, wintypes.LPARAM]
    user32.EnumChildWindows.restype = wintypes.BOOL
    user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]

    class LASTINPUTINFO(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]

    user32.GetLastInputInfo.argtypes = [ctypes.POINTER(LASTINPUTINFO)]
    user32.GetLastInputInfo.restype = wintypes.BOOL
    kernel32.GetTickCount.restype = wintypes.DWORD


WS_EX_TOPMOST = 0x00000008
FRAME_BITS = WS_EX_LAYERED | WS_EX_TOOLWINDOW   # yalnizca bunlar degisince cerceve yeniden hesaplanir


def _set_exstyle(hwnd: int, add: int = 0, remove: int = 0) -> bool:
    """Genisletilmis stili yalnizca GERCEKTEN degisiyorsa yaz. v4.4: WS_EX_TRANSPARENT / NOACTIVATE degisiminde
    SWP_FRAMECHANGED GONDERILMEZ (DWM yonlendirme yuzeyini sifirlayip pencereyi bir kare kaybettiriyordu = titreme)."""
    if not IS_WIN or not hwnd:
        return False
    cur = user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)
    new = (cur | add) & ~remove
    if new == cur:
        return False
    user32.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new)
    if (new ^ cur) & FRAME_BITS:
        user32.SetWindowPos(hwnd, None, 0, 0, 0, 0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED)
    return True


def set_click_through(hwnd: int, enabled: bool, island_open: bool = False, children: bool = True) -> None:
    """WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE ekle/kaldir.
    island_open: Island uzerindeyken TRANSPARENT hic eklenmez (ekle-sonra-kaldir gidip gelmesi yok).
    children=False: periyodik bekcide Chromium alt pencerelerine dokunulmaz."""
    if not IS_WIN or not hwnd:
        return
    try:
        if enabled:
            want = OVERLAY_STYLES & ~(WS_EX_TRANSPARENT if island_open else 0)
            _set_exstyle(hwnd, add=want, remove=WS_EX_TRANSPARENT if island_open else 0)
        else:
            _set_exstyle(hwnd, remove=WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)
        if not children:
            return
        enabled = enabled and not island_open

        def child_cb(child: int, _lparam: int) -> bool:
            if enabled:
                _set_exstyle(child, add=WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)
            else:
                _set_exstyle(child, remove=WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)
            return True

        cb = WNDENUMPROC(child_cb)
        user32.EnumChildWindows(hwnd, cb, 0)
    except Exception:
        log.exception("tiklama gecirgenligi uygulanamadi")


def set_transparent(hwnd: int, on: bool) -> None:
    """Yalnizca WS_EX_TRANSPARENT'i ac/kapat (LAYERED/TOOLWINDOW/NOACTIVATE korunur).
    Pencere yeniden olusturulmaz / gosterilmez: Dynamic Island hover'inda titreme olmaz."""
    if not IS_WIN or not hwnd:
        return
    try:
        if on:
            _set_exstyle(hwnd, add=WS_EX_TRANSPARENT)
        else:
            _set_exstyle(hwnd, remove=WS_EX_TRANSPARENT)

        def child_cb(child: int, _lparam: int) -> bool:
            _set_exstyle(child, add=WS_EX_TRANSPARENT) if on else _set_exstyle(child, remove=WS_EX_TRANSPARENT)
            return True

        cb = WNDENUMPROC(child_cb)
        user32.EnumChildWindows(hwnd, cb, 0)
    except Exception:
        log.exception("WS_EX_TRANSPARENT degistirilemedi")


def set_topmost(hwnd: int) -> None:
    """Zaten en ustteyse dokunma (her 2 sn'de SetWindowPos = gereksiz DWM yeniden kompozisyonu)."""
    if not IS_WIN or not hwnd:
        return
    try:
        if user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST:
            return
        user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
    except Exception:
        log.exception("topmost uygulanamadi")


def idle_seconds() -> float:
    """GetLastInputInfo ile sistem bosta kalma suresi."""
    if not IS_WIN:
        return 0.0
    info = LASTINPUTINFO()
    info.cbSize = ctypes.sizeof(LASTINPUTINFO)
    if not user32.GetLastInputInfo(ctypes.byref(info)):
        return 0.0
    now = kernel32.GetTickCount()
    return ((now - info.dwTime) & 0xFFFFFFFF) / 1000.0


def read_qrc_text(path: str) -> str:
    f = QFile(path)
    if not f.open(QIODevice.OpenModeFlag.ReadOnly):
        return ""
    try:
        return bytes(f.readAll()).decode("utf-8", errors="replace")
    finally:
        f.close()


class LunePage(QWebEnginePage):
    """JS konsol mesajlarini gunluge yazar (hata ayiklama ve selftest icin)."""

    console_errors: list[str] = []

    def javaScriptConsoleMessage(self, level, message, line, source):  # noqa: N802
        text = f"[JS] {message} ({source}:{line})"
        if level == QWebEnginePage.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
            log.error(text)
            LunePage.console_errors.append(text)
        elif message.startswith("[SLEEP]") or message.startswith("[WAKE]"):
            log.info(text)
        else:
            log.debug(text)


class LuneWindow(QWebEngineView):
    """Tek monitor icin bir QWebEngine penceresi. kind: 'overlay' (seffaf/tiklama gecirgen) veya 'full'."""

    def __init__(self, wid: str, screen: QScreen, kind: str, bridge: QObject,
                 profile: QWebEngineProfile, ui_index: Path) -> None:
        super().__init__()
        self.wid = wid
        self.kind = kind
        self._screen = screen
        self._click_through = kind == "overlay"
        self._island_open = False   # Dynamic Island genisken tiklanabilir (yalnizca TRANSPARENT kalkar)
        self.suspended = False
        self._page = LunePage(profile, self)
        self.setPage(self._page)
        self._channel = QWebChannel(self._page)
        self._channel.registerObject("bridge", bridge)
        self._page.setWebChannel(self._channel)
        self.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)

        flags = Qt.WindowType.Window | Qt.WindowType.FramelessWindowHint
        if kind == "overlay":
            flags |= Qt.WindowType.WindowStaysOnTopHint | Qt.WindowType.Tool | Qt.WindowType.WindowDoesNotAcceptFocus
            self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
            self.setAttribute(Qt.WidgetAttribute.WA_NoSystemBackground, True)
            self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating, True)
            self.setStyleSheet("background: transparent;")
            self._page.setBackgroundColor(QColor(0, 0, 0, 0))
        else:
            self._page.setBackgroundColor(QColor("#000000"))
        self.setWindowFlags(flags)
        self.setWindowTitle("LuneWin")

        s = self._page.settings()
        s.setAttribute(QWebEngineSettings.WebAttribute.ShowScrollBars, False)
        s.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessFileUrls, True)
        s.setAttribute(QWebEngineSettings.WebAttribute.Accelerated2dCanvasEnabled, True)
        s.setAttribute(QWebEngineSettings.WebAttribute.PlaybackRequiresUserGesture, False)

        url = QUrl.fromLocalFile(str(ui_index))
        url.setQuery(f"wid={wid}")
        self._page.loadFinished.connect(self._on_loaded)
        self._page.load(url)

        self._guard = QTimer(self)
        self._guard.setInterval(2000)
        self._guard.timeout.connect(self._guard_tick)

    # ------------------------------------------------------------ yerlesim
    def show_on(self, screen: QScreen) -> None:
        self._screen = screen
        geo = screen.geometry()
        self.winId()
        handle = self.windowHandle()
        if handle is not None:
            handle.setScreen(screen)
        self.setGeometry(geo)
        if self.kind == "overlay":
            self.show()
            QTimer.singleShot(120, self._reapply)
        else:
            self.showFullScreen()
        self._guard.start()

    def reposition(self, screen: QScreen) -> None:
        if screen is self._screen and self.geometry() == screen.geometry():
            return
        self._screen = screen
        handle = self.windowHandle()
        if handle is not None:
            handle.setScreen(screen)
        self.setGeometry(screen.geometry())

    def hwnd(self) -> int:
        try:
            return int(self.winId())
        except Exception:
            return 0

    # ------------------------------------------------------------ click-through
    def set_interactive(self, interactive: bool) -> None:
        """Ayarlar cekmecesi icin gecici olarak tiklamayi ac/kapat."""
        if self.kind != "overlay":
            return
        self._click_through = not interactive
        self._reapply()
        if interactive:
            self.activateWindow()
            self.raise_()

    def set_island_hover(self, open_: bool) -> None:
        """Fare adanin ustundeyken medya butonlari tiklanabilsin: odak calmadan TRANSPARENT'i kaldir."""
        if self.kind != "overlay" or open_ == self._island_open:
            return
        self._island_open = open_
        if self._click_through and self.isVisible():
            set_transparent(self.hwnd(), not open_)

    def _reapply(self, children: bool = True) -> None:
        if self.kind != "overlay" or not self.isVisible():
            return
        hwnd = self.hwnd()
        set_click_through(hwnd, self._click_through, self._island_open, children)
        if self._click_through:
            set_topmost(hwnd)

    def _guard_tick(self) -> None:
        """Periyodik bekci: yalnizca ana pencere stili + topmost; degisiklik yoksa HICBIR Win32 yazimi yapmaz."""
        self._reapply(children=False)

    # ------------------------------------------------------------ Game Mode
    def suspend(self) -> None:
        """Gizle: QtWebEngine gizli sayfada rAF/animasyonlari durdurur (0 GPU)."""
        if self.suspended:
            return
        self.suspended = True
        self._guard.stop()
        self.hide()

    def resume(self) -> None:
        if not self.suspended:
            return
        self.suspended = False
        self.show_on(self._screen)

    def _on_loaded(self, ok: bool) -> None:
        if not ok:
            log.error("UI yuklenemedi: %s", self.wid)
            return
        QTimer.singleShot(150, self._reapply)
        QTimer.singleShot(1200, self._reapply)

    def destroy_view(self) -> None:
        self._guard.stop()
        try:
            self._page.setWebChannel(None)
        except Exception:
            log.debug("webchannel ayrilamadi")
        self.hide()
        self.deleteLater()


class WindowManager(QObject):
    """Monitor rol haritasina gore pencereleri olusturur, gunceller, yok eder."""

    def __init__(self, bridge: QObject, ui_index: Path, parent: Optional[QObject] = None) -> None:
        super().__init__(parent)
        self._bridge = bridge
        self._ui_index = ui_index
        self._windows: dict[str, LuneWindow] = {}
        self._drawer_wid: Optional[str] = None
        self.profile = QWebEngineProfile(self)  # off-the-record: disk onbellegi yok
        self._install_webchannel_script()

    def _install_webchannel_script(self) -> None:
        source = read_qrc_text(":/qtwebchannel/qwebchannel.js")
        if not source:
            log.error("qwebchannel.js bulunamadi")
            return
        script = QWebEngineScript()
        script.setName("lunewin-qwebchannel")
        script.setSourceCode(source)
        script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentCreation)
        script.setWorldId(QWebEngineScript.ScriptWorldId.MainWorld)
        script.setRunsOnSubFrames(False)
        self.profile.scripts().insert(script)

    @staticmethod
    def screen_id(index: int) -> str:
        return f"m{index}"

    def apply_layout(self, layout: dict[str, tuple[QScreen, str]]) -> dict[str, str]:
        """layout: wid -> (screen, role in fullscreen|overlay|secondary). Doner: wid -> role."""
        wanted_kind = {wid: ("overlay" if role == "overlay" else "full") for wid, (_s, role) in layout.items()}
        for wid in list(self._windows):
            win = self._windows[wid]
            if wid not in layout or win.kind != wanted_kind[wid]:
                if self._drawer_wid == wid:
                    self._drawer_wid = None
                win.destroy_view()
                del self._windows[wid]
        for wid, (screen, role) in layout.items():
            win = self._windows.get(wid)
            if win is None:
                win = LuneWindow(wid, screen, wanted_kind[wid], self._bridge, self.profile, self._ui_index)
                self._windows[wid] = win
                win.show_on(screen)
            else:
                win.reposition(screen)
        return {wid: role for wid, (_s, role) in layout.items()}

    def window_ids(self) -> list[str]:
        return list(self._windows)

    # ------------------------------------------------------------ cekmece
    def pick_drawer_target(self) -> Optional[str]:
        if not self._windows:
            return None
        from PySide6.QtGui import QCursor
        screen = QGuiApplication.screenAt(QCursor.pos())
        for wid, win in self._windows.items():
            if win._screen is screen:
                return wid
        return next(iter(self._windows))

    def drawer_wid(self) -> Optional[str]:
        return self._drawer_wid

    def set_drawer(self, wid: Optional[str]) -> None:
        """wid verilirse o pencerede cekmece acik (tiklama gecirgenligi kalkar); None ise kapali (geri yuklenir)."""
        previous = self._drawer_wid
        self._drawer_wid = wid
        if previous and previous != wid and previous in self._windows:
            self._windows[previous].set_interactive(False)
        if wid and wid in self._windows:
            self._windows[wid].set_interactive(True)
        elif previous and previous in self._windows:
            self._windows[previous].set_interactive(False)

    def windows(self) -> list["LuneWindow"]:
        return list(self._windows.values())

    def get(self, wid: str) -> Optional["LuneWindow"]:
        return self._windows.get(wid)

    def suspend_all(self) -> None:
        for w in self._windows.values():
            w.suspend()

    def resume_all(self) -> None:
        for w in self._windows.values():
            w.resume()

    def close_all(self) -> None:
        for win in list(self._windows.values()):
            win.destroy_view()
        self._windows.clear()
