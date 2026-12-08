"""Auto Game Mode: tam ekran oyun / uygulama algilama (Win32, yonetici izni gerektirmez).

SHQueryUserNotificationState (QUNS_BUSY / QUNS_RUNNING_D3D_FULL_SCREEN / QUNS_PRESENTATION_MODE) +
GetForegroundWindow penceresinin bulundugu monitoru tamamen kaplayip kaplamadigi (borderless oyunlar).
Kendi (LuneWin) pencereleri, explorer.exe ve masaustu/gorev cubugu siniflari haric tutulur.
"""
from __future__ import annotations

import ctypes
import logging
import os
import sys

log = logging.getLogger("lunewin.game")

IS_WIN = sys.platform == "win32"
QUNS_BUSY = 2
QUNS_RUNNING_D3D_FULL_SCREEN = 3
QUNS_PRESENTATION_MODE = 4
EXCLUDED_PROCS = {
    # kabuk + kendimiz
    "explorer.exe", "lunewin.exe", "python.exe", "pythonw.exe", "py.exe", "searchhost.exe", "shellexperiencehost.exe",
    "startmenuexperiencehost.exe", "lockapp.exe", "textinputhost.exe", "applicationframehost.exe",
    # normal masaustu uygulamalari (maksimize / F11 olsa bile oyun degildir)
    "spotify.exe", "chrome.exe", "msedge.exe", "firefox.exe", "opera.exe", "opera_gx.exe", "brave.exe", "vivaldi.exe",
    "discord.exe", "whatsapp.exe", "telegram.exe", "code.exe", "vlc.exe", "music.ui.exe", "applemusic.exe", "itunes.exe",
    "deezer.exe", "tidal.exe", "youtube music.exe", "obs64.exe", "steamwebhelper.exe", "notepad.exe", "winword.exe", "excel.exe",
}
WS_CAPTION = 0x00C00000
WS_THICKFRAME = 0x00040000
GWL_STYLE = -16
EXCLUDED_CLASSES = {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow"}

if IS_WIN:
    from ctypes import wintypes
    _user32 = ctypes.WinDLL("user32", use_last_error=True)
    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _shell32 = ctypes.WinDLL("shell32", use_last_error=True)

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]

    _user32.GetForegroundWindow.restype = wintypes.HWND
    _user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    _user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
    _user32.MonitorFromWindow.restype = wintypes.HANDLE
    _user32.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.POINTER(MONITORINFO)]
    _user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    _user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    _user32.IsWindowVisible.argtypes = [wintypes.HWND]
    _user32.IsZoomed.argtypes = [wintypes.HWND]
    _user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    _user32.GetWindowLongW.restype = ctypes.c_long
    _kernel32.OpenProcess.restype = wintypes.HANDLE
    _kernel32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    _shell32.SHQueryUserNotificationState.argtypes = [ctypes.POINTER(ctypes.c_int)]


def notification_state() -> int:
    if not IS_WIN:
        return 0
    st = ctypes.c_int(0)
    try:
        if _shell32.SHQueryUserNotificationState(ctypes.byref(st)) == 0:
            return st.value
    except Exception:
        log.debug("SHQueryUserNotificationState basarisiz", exc_info=True)
    return 0


def _process_name(pid: int) -> str:
    h = _kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(520)
        size = wintypes.DWORD(520)
        if _kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            return os.path.basename(buf.value).lower()
        return ""
    finally:
        _kernel32.CloseHandle(h)


def foreground_fullscreen(own_hwnds: set[int]) -> tuple[bool, str]:
    """On plandaki pencere monitorunu tamamen kapliyor mu? (kendi pencerelerimiz ve kabuk haric)"""
    if not IS_WIN:
        return False, ""
    hwnd = _user32.GetForegroundWindow()
    if not hwnd or int(hwnd) in own_hwnds or not _user32.IsWindowVisible(hwnd):
        return False, ""
    cls = ctypes.create_unicode_buffer(256)
    _user32.GetClassNameW(hwnd, cls, 256)
    if cls.value in EXCLUDED_CLASSES:
        return False, ""
    pid = wintypes.DWORD(0)
    _user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if pid.value == os.getpid():
        return False, ""
    name = _process_name(pid.value)
    if name in EXCLUDED_PROCS:
        return False, name
    rect = wintypes.RECT()
    if not _user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        return False, name
    mon = _user32.MonitorFromWindow(hwnd, 2)  # MONITOR_DEFAULTTONEAREST
    mi = MONITORINFO()
    mi.cbSize = ctypes.sizeof(MONITORINFO)
    if not mon or not _user32.GetMonitorInfoW(mon, ctypes.byref(mi)):
        return False, name
    # Maksimize pencereler (Spotify, tarayici...) oyun degildir: GetWindowRect monitoru ~8 px tasar, IsZoomed = 1
    if _user32.IsZoomed(hwnd):
        return False, name
    # Gercek tam ekran oyun: WS_OVERLAPPEDWINDOW cercevesi (baslik / boyutlanabilir kenar) YOK
    style = _user32.GetWindowLongW(hwnd, GWL_STYLE) & 0xFFFFFFFF
    if style & WS_CAPTION == WS_CAPTION or style & WS_THICKFRAME:
        return False, name
    m = mi.rcMonitor
    tol = 2   # birebir kaplama (±2 px); tasan pencere sayilmaz
    covers = (abs(rect.left - m.left) <= tol and abs(rect.top - m.top) <= tol
              and abs(rect.right - m.right) <= tol and abs(rect.bottom - m.bottom) <= tol)
    return covers, name


def game_active(own_hwnds: set[int]) -> tuple[bool, str]:
    """(oyun/tam ekran aktif mi, neden)"""
    if not IS_WIN:
        return False, ""
    try:
        st = notification_state()
        full, name = foreground_fullscreen(own_hwnds)
        if name in EXCLUDED_PROCS:
            return False, ""
        if st == QUNS_RUNNING_D3D_FULL_SCREEN and name:
            return True, f"D3D tam ekran ({name})"
        if full:
            return True, f"cercevesiz tam ekran pencere ({name or '?'}, QUNS={st})"
        # QUNS_BUSY / sunum modu TEK BASINA tetiklemez (maksimize uygulamalarda yanlis pozitif veriyordu)
    except Exception:
        log.exception("oyun algilama hatasi")
    return False, ""
