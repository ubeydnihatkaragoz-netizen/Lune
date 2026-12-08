# LuneWin

Windows 11 için sese duyarlı, kelime zamanlamalı şarkı sözü görselleştirici. Tam ekran sahneler, ekran koruyucu, tıklama geçiren masaüstü overlay'i ve Dynamic Island.

## Kurulum
1. Python 3.12+ kur.
2. `install.bat` → sanal ortamı kurar ve bağımlılıkları yükler.
3. `LuneWin.bat` ile başlat.

## Kısayollar
| Kısayol | İşlev |
|---|---|
| `Ctrl+Alt+D` | Dynamic Island aç/kapa |
| `Ctrl+Alt+G` | Otomatik oyun modu aç/kapa |
| `Ctrl+Alt+W` | Yanlış söz → başka sürüm |
| `Ctrl+Alt+←/→` | Şarkı ofseti ∓50 ms |
| `Ctrl+F` / `/` | Şarkı ara |

## Yapı
- `main.py` — orkestrasyon (Qt, QWebChannel köprüsü, pencereler, tepsi, kısayollar)
- `core/` — medya (SMTC), ses (WASAPI + FFT + SuperFlux), söz motoru ve sağlayıcılar, oynatma saati, oyun modu, pencere yönetimi, arama ve Spotify bağlantısı
- `ui/` — HTML/CSS/JS arayüz, karaoke motoru, WebGL arka plan, `scenes/` sahne modülleri

Ayarlar ve günlük: `%USERPROFILE%\.lunewin\` ve `logs/lunewin.log`.

## Test
```
python main.py --selftest 60
python -m core.audio_reactive --bench
```

---

# LuneWin (English)

Audio-reactive, word-synced lyrics visualizer for Windows 11: full-screen scenes, screensaver, click-through desktop overlay and a Dynamic Island.

## Setup
1. Install Python 3.12+.
2. Run `install.bat` (creates the virtual environment and installs dependencies).
3. Start with `LuneWin.bat`.

## Shortcuts
| Shortcut | Action |
|---|---|
| `Ctrl+Alt+D` | Toggle Dynamic Island |
| `Ctrl+Alt+G` | Toggle auto game mode |
| `Ctrl+Alt+W` | Wrong lyrics → try another version |
| `Ctrl+Alt+←/→` | Per-song offset ∓50 ms |
| `Ctrl+F` / `/` | Search songs |

## Layout
- `main.py` — orchestration (Qt, QWebChannel bridge, windows, tray, hotkeys)
- `core/` — media (SMTC), audio (WASAPI + FFT + SuperFlux), lyrics engine and providers, playback clock, game mode, window management, search and Spotify connection
- `ui/` — HTML/CSS/JS interface, karaoke engine, WebGL background, `scenes/` modules

Settings and logs: `%USERPROFILE%\.lunewin\` and `logs/lunewin.log`.
