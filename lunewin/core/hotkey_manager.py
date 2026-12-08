"""Win32 RegisterHotKey + QAbstractNativeEventFilter (yonetici izni gerektirmez)."""
from __future__ import annotations

import ctypes
import logging
import sys
from typing import Callable

from PySide6.QtCore import QAbstractNativeEventFilter, QCoreApplication

log = logging.getLogger("lunewin.hotkeys")

IS_WIN = sys.platform == "win32"
WM_HOTKEY = 0x0312
MOD_ALT, MOD_CONTROL, MOD_SHIFT, MOD_WIN, MOD_NOREPEAT = 0x1, 0x2, 0x4, 0x8, 0x4000
VK = {"L": 0x4C, "A": 0x41, "B": 0x42, "S": 0x53, "M": 0x4D, "D": 0x44, "G": 0x47, "W": 0x57, "LEFT": 0x25, "RIGHT": 0x27, "ESC": 0x1B}

if IS_WIN:
    from ctypes import wintypes
    _user32 = ctypes.WinDLL("user32", use_last_error=True)
    _user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
    _user32.RegisterHotKey.restype = wintypes.BOOL
    _user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
    _user32.UnregisterHotKey.restype = wintypes.BOOL


class _Filter(QAbstractNativeEventFilter):
    def __init__(self, owner: "HotkeyManager") -> None:
        super().__init__()
        self._owner = owner

    def nativeEventFilter(self, eventType, message):  # noqa: N802
        if not IS_WIN:
            return False, 0
        try:
            if bytes(eventType) != b"windows_generic_MSG":
                return False, 0
            msg = wintypes.MSG.from_address(int(message))
            if msg.message == WM_HOTKEY:
                self._owner._dispatch(int(msg.wParam))
                return True, 0
        except Exception:
            log.exception("native event isleme hatasi")
        return False, 0


class HotkeyManager:
    """Ctrl+Alt+... kisayollari. ESC gibi dinamik kisayollar icin register/unregister destekler."""

    def __init__(self) -> None:
        self._filter = _Filter(self)
        self._handlers: dict[int, Callable[[], None]] = {}
        self._names: dict[str, int] = {}
        self._next_id = 0xB000
        self.failed: list[str] = []
        app = QCoreApplication.instance()
        if app is not None:
            app.installNativeEventFilter(self._filter)

    def register(self, name: str, modifiers: int, vk: int, handler: Callable[[], None], repeat: bool = False) -> bool:
        if name in self._names:
            return True
        if not IS_WIN:
            self.failed.append(name)
            return False
        hid = self._next_id
        self._next_id += 1
        flags = modifiers | (0 if repeat else MOD_NOREPEAT)
        if not _user32.RegisterHotKey(None, hid, flags, vk):
            err = ctypes.get_last_error()
            log.warning("Kisayol kaydedilemedi: %s (hata %s) - baska bir uygulama kullaniyor olabilir", name, err)
            self.failed.append(name)
            return False
        self._names[name] = hid
        self._handlers[hid] = handler
        return True

    def unregister(self, name: str) -> None:
        hid = self._names.pop(name, None)
        if hid is None:
            return
        self._handlers.pop(hid, None)
        if IS_WIN:
            _user32.UnregisterHotKey(None, hid)

    def is_registered(self, name: str) -> bool:
        return name in self._names

    def unregister_all(self) -> None:
        for name in list(self._names):
            self.unregister(name)

    def _dispatch(self, hid: int) -> None:
        handler = self._handlers.get(hid)
        if handler is None:
            return
        try:
            handler()
        except Exception:
            log.exception("kisayol islevi hata verdi")
