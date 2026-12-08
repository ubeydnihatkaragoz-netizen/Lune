"""Spotify baglantisi: OAuth 2.0 Authorization Code + PKCE (gizli anahtar YOK; kullanicinin kendi Client ID'si).

Akis: Bagla -> 127.0.0.1:8765 uzerinde tek istekli yerel sunucu + tarayicida Spotify izin sayfasi -> kod -> token.
Yenileme belirteci APP_DIR/spotify_auth.json'da saklanir. Oynatma (PUT /me/player/play) Spotify Premium ister.
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any, Optional

log = logging.getLogger("lunewin.spotify")

REDIRECT_PORT = 8765
REDIRECT_URI = f"http://127.0.0.1:{REDIRECT_PORT}/callback"
SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing user-read-private"
UA = "LuneWin/4.0"
TIMEOUT = 8


class SpotifyError(Exception):
    def __init__(self, status: int, msg: str, reason: str = "") -> None:
        super().__init__(f"{status} {msg}")
        self.status, self.reason = status, reason


def _b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


class SpotifyAuth:
    def __init__(self, store: Path) -> None:
        self.store = store
        self.client_id = ""
        self._lock = threading.Lock()
        self._d: dict[str, Any] = {}
        try:
            self._d = json.loads(store.read_text("utf-8"))
        except (OSError, ValueError):
            self._d = {}

    # ---------------------------------------------------------------- durum
    @property
    def connected(self) -> bool:
        return bool(self._d.get("refresh_token")) and self._d.get("client_id") == self.client_id and bool(self.client_id)

    @property
    def user(self) -> str:
        return str(self._d.get("user", ""))

    def _save(self) -> None:
        try:
            self.store.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.store.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._d), "utf-8")
            os.replace(tmp, self.store)
        except OSError:
            log.exception("spotify_auth kaydedilemedi")

    def disconnect(self) -> None:
        with self._lock:
            self._d = {}
            self._save()

    # ---------------------------------------------------------------- giris (bloklar; arka plan thread'inde cagir)
    def login(self, timeout: float = 180.0) -> str:
        if not self.client_id:
            raise SpotifyError(0, "Client ID yok", "no_client_id")
        verifier = _b64url(secrets.token_bytes(48))
        challenge = _b64url(hashlib.sha256(verifier.encode()).digest())
        state = _b64url(secrets.token_bytes(12))
        got: dict[str, str] = {}

        class H(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                if not self.path.startswith("/callback"):
                    self.send_response(404); self.end_headers(); return
                got.update({k: v[0] for k, v in q.items()})
                ok = "code" in got and got.get("state") == state
                body = ("<h2 style='font-family:sans-serif'>LuneWin: Spotify bağlandı ✓</h2><p style='font-family:sans-serif'>Bu sekmeyi kapatabilirsin.</p>"
                        if ok else "<h2 style='font-family:sans-serif'>LuneWin: bağlantı başarısız</h2>")
                self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.end_headers()
                self.wfile.write(body.encode("utf-8"))

            def log_message(self, *a: Any) -> None:
                pass

        srv = HTTPServer(("127.0.0.1", REDIRECT_PORT), H)
        srv.timeout = 1.0
        url = "https://accounts.spotify.com/authorize?" + urllib.parse.urlencode({
            "client_id": self.client_id, "response_type": "code", "redirect_uri": REDIRECT_URI, "scope": SCOPES,
            "code_challenge_method": "S256", "code_challenge": challenge, "state": state})
        webbrowser.open(url)
        end = time.time() + timeout
        try:
            while not got and time.time() < end:
                srv.handle_request()
        finally:
            srv.server_close()
        if not got:
            raise SpotifyError(0, "zaman asimi", "timeout")
        if got.get("state") != state or "code" not in got:
            raise SpotifyError(0, got.get("error", "izin verilmedi"), "denied")
        tok = self._token_request({"grant_type": "authorization_code", "code": got["code"], "redirect_uri": REDIRECT_URI,
                                   "client_id": self.client_id, "code_verifier": verifier})
        with self._lock:
            self._d = {"client_id": self.client_id, "refresh_token": tok["refresh_token"], "access_token": tok["access_token"],
                       "exp": time.time() + float(tok.get("expires_in", 3600))}
        try:
            me = self.api("GET", "/me")
            self._d["user"] = me.get("display_name") or me.get("id") or ""
            self._d["product"] = me.get("product", "")
            self._d["country"] = me.get("country", "")
        except Exception:
            pass
        self._save()
        return self.user

    def _token_request(self, form: dict[str, str]) -> dict[str, Any]:
        req = urllib.request.Request("https://accounts.spotify.com/api/token", data=urllib.parse.urlencode(form).encode(),
                                     headers={"Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            raise SpotifyError(e.code, e.read().decode("utf-8", "replace")[:200], "token")

    def access_token(self) -> str:
        with self._lock:
            if self._d.get("access_token") and time.time() < float(self._d.get("exp", 0)) - 60:
                return str(self._d["access_token"])
            rt = self._d.get("refresh_token")
        if not rt:
            raise SpotifyError(401, "bagli degil", "not_connected")
        tok = self._token_request({"grant_type": "refresh_token", "refresh_token": rt, "client_id": self.client_id})
        with self._lock:
            self._d["access_token"] = tok["access_token"]
            self._d["exp"] = time.time() + float(tok.get("expires_in", 3600))
            if tok.get("refresh_token"):
                self._d["refresh_token"] = tok["refresh_token"]   # PKCE'de yenileme belirteci donebilir
            self._save()
        return str(self._d["access_token"])

    # ---------------------------------------------------------------- Web API
    def api(self, method: str, path: str, body: Optional[dict[str, Any]] = None, params: Optional[dict[str, Any]] = None) -> Any:
        url = "https://api.spotify.com/v1" + path + ("?" + urllib.parse.urlencode(params) if params else "")
        data = json.dumps(body).encode() if body is not None else (b"" if method in ("PUT", "POST") else None)
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": "Bearer " + self.access_token(), "Content-Type": "application/json", "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                raw = r.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            txt = e.read().decode("utf-8", "replace")
            reason = ""
            try:
                reason = json.loads(txt).get("error", {}).get("reason", "")
            except ValueError:
                pass
            raise SpotifyError(e.code, txt[:200], reason)

    def search(self, q: str, limit: int = 10) -> list[dict[str, Any]]:
        # market=from_token "user-read-private" izni ister (eski baglantilarda yok -> 403 Insufficient client scope).
        # Ulke biliniyorsa onu kullan, yoksa market'siz ara; 403 olursa market'siz tekrar dene.
        params: dict[str, Any] = {"q": q, "type": "track", "limit": limit}
        if self._d.get("country"):
            params["market"] = self._d["country"]
        d = None
        for _ in range(3):
            try:
                d = self.api("GET", "/search", params=params)
                break
            except SpotifyError as e:
                if e.status == 403 and "market" in params:
                    params.pop("market"); continue
                if e.status == 400 and "limit" in str(e).lower() and params["limit"] > 5:
                    params["limit"] = 5; continue          # gelistirici modunda arama limiti daha dusuk olabilir
                raise
        d = d or {}
        out = []
        for t in (d.get("tracks") or {}).get("items", []):
            imgs = (t.get("album") or {}).get("images") or []
            out.append({"id": t.get("id"), "title": t.get("name", ""), "artist": ", ".join(a.get("name", "") for a in t.get("artists", [])),
                        "album": (t.get("album") or {}).get("name", ""), "art": (imgs[1] if len(imgs) > 1 else (imgs[0] if imgs else {})).get("url", ""),
                        "duration": round((t.get("duration_ms") or 0) / 1000), "uri": t.get("uri"), "source": "spotify"})
        return out

    def play(self, uri: str, launch: Any = None) -> str:
        """Dogrudan cal (Premium). Aktif cihaz yoksa bilgisayar cihazini sec; o da yoksa uygulamayi acip yeniden dene."""
        def devices() -> list[dict[str, Any]]:
            return (self.api("GET", "/me/player/devices") or {}).get("devices", [])

        def pick(devs: list[dict[str, Any]]) -> Optional[str]:
            act = [d for d in devs if d.get("is_active")]
            comp = [d for d in devs if d.get("type") == "Computer"]
            d = (act or comp or devs or [None])[0]
            return d.get("id") if d else None

        try:
            self.api("PUT", "/me/player/play", {"uris": [uri]})
            return "played"
        except SpotifyError as e:
            if e.status == 403 or e.reason == "PREMIUM_REQUIRED":
                raise
            if e.status != 404:
                raise
        dev = pick(devices())
        if dev is None and launch is not None:
            launch()                       # spotify: URI -> masaustu uygulamasi acilir
            for _ in range(10):
                time.sleep(1.0)
                dev = pick(devices())
                if dev:
                    break
        if dev is None:
            raise SpotifyError(404, "cihaz yok", "NO_ACTIVE_DEVICE")
        self.api("PUT", "/me/player/play", {"uris": [uri]}, params={"device_id": dev})
        return "played"
