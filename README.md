# Lune 🌙

**[Türkçe](#türkçe) · [English](#english)**

Sese duyarlı, kelime zamanlamalı şarkı sözü ve müzik görselleştirici — Windows 11 ve Android.
*Audio-reactive, word-synced lyrics & music visualizer for Windows 11 and Android.*

---

## Türkçe

| Proje | Açıklama |
|---|---|
| **[LuneWin](lunewin/)** | Windows 11 masaüstü: tam ekran sahneler, ekran koruyucu, tıklama geçiren masaüstü overlay'i ve Dynamic Island |
| **[LuneDroid](lunedroid/)** | Android: 120/144 Hz AMOLED sahneler, yüzen kapsül, sistem sesi analizi |

### Özellikler
- **Kelime kelime senkron sözler:** Better Lyrics (TTML, kelime/hece) → LRCLIB zinciri, yerel SQLite önbellek. Aynı şarkının birden çok yüklemesi arasında *çoğunluk oyu* ile doğru sürüm seçimi; "Yanlış söz" ile başka sürüm.
- **Strict Real-Time Reveal:** Kelime yalnızca söylendiği anda görünür; Whole-Word Focus ve Smooth Sweep stilleri.
- **Drift düzeltmeli oynatma saati:** <20 ms dokunma, 20–150 ms yumuşak düzeltme, >150 ms atlama; şarkı bazlı ofset.
- **Ses analizi:** WASAPI loopback / AudioPlaybackCapture, 64 bant FFT, SuperFlux vuruş algılama, kick/snare/vokal/ortam zarfları.
- **Sahneler:** Editorial Ripple, Constellation, Circular Halo Spectrum (7 stil), Kinetic Highlighter, Book Page, 3D Space Depth, Pure AMOLED.
- **Görsel:** WebGL2 akışkan arka plan (Windows), AGSL akışkan arka plan (Android 13+), Ambient Edge Glow, kapaktan renk paleti.
- **Windows'a özel:** Dynamic Island (`Ctrl+Alt+D`), otomatik oyun modu (`Ctrl+Alt+G`), çoklu monitör, presetler, ekran koruyucu.
- **Arama ve Bağlantılar:** Spotify (OAuth PKCE, Premium ile doğrudan çalma), YouTube Music, Apple Music.

### Hızlı başlangıç
**LuneWin** (Windows 11, Python 3.12+)
```bat
cd lunewin
install.bat
LuneWin.bat
```
**LuneDroid** (Android 10+)
```bash
cd lunedroid
./gradlew assembleDebug     # app/build/outputs/apk/debug/app-debug.apk
```
Spotify bağlantısı için kendi ücretsiz Spotify Developer uygulamanı oluştur (Redirect URI: `http://127.0.0.1:8765/callback`) ve Client ID'yi LuneWin → Ayarlar → Bağlantılar'a gir. Kodda hiçbir API anahtarı yoktur.

### Teknoloji
| | LuneWin | LuneDroid |
|---|---|---|
| Dil | Python 3.12 | Kotlin |
| Arayüz | PySide6 (QWebEngineView) + HTML/CSS/Canvas2D/WebGL2 | Jetpack Compose + Canvas + AGSL |
| Medya | Windows SMTC (winrt) | MediaSession + NotificationListenerService |
| Ses | WASAPI loopback (pyaudiowpatch) + NumPy FFT | AudioPlaybackCapture / Visualizer |

### Teşekkür
Söz verileri: [LRCLIB](https://lrclib.net) ve [Better Lyrics](https://github.com/better-lyrics/api). Şarkı sözleri hak sahiplerine aittir; bu depo hiçbir söz içeriği barındırmaz.

---

## English

| Project | Description |
|---|---|
| **[LuneWin](lunewin/)** | Windows 11 desktop: full-screen scenes, screensaver, click-through desktop overlay and a Dynamic Island |
| **[LuneDroid](lunedroid/)** | Android: 120/144 Hz AMOLED scenes, floating capsule, system audio analysis |

### Features
- **Word-by-word synced lyrics:** Better Lyrics (TTML, word/syllable timing) → LRCLIB chain with a local SQLite cache. When a song has several community uploads, a *majority vote* picks the right version; "Wrong lyrics" fetches another one.
- **Strict Real-Time Reveal:** a word appears only at the moment it is sung; Whole-Word Focus and Smooth Sweep styles.
- **Drift-corrected playback clock:** <20 ms ignored, 20–150 ms smoothed, >150 ms treated as a seek; per-song offset.
- **Audio analysis:** WASAPI loopback / AudioPlaybackCapture, 64-band FFT, SuperFlux onset detection, kick/snare/vocal/ambient envelopes.
- **Scenes:** Editorial Ripple, Constellation, Circular Halo Spectrum (7 styles), Kinetic Highlighter, Book Page, 3D Space Depth, Pure AMOLED.
- **Visuals:** WebGL2 fluid background (Windows), AGSL fluid background (Android 13+), Ambient Edge Glow, palette extracted from album art.
- **Windows only:** Dynamic Island (`Ctrl+Alt+D`), auto game mode (`Ctrl+Alt+G`), multi-monitor, presets, screensaver.
- **Search & Connections:** Spotify (OAuth PKCE, direct playback with Premium), YouTube Music, Apple Music.

### Quick start
**LuneWin** (Windows 11, Python 3.12+)
```bat
cd lunewin
install.bat
LuneWin.bat
```
**LuneDroid** (Android 10+)
```bash
cd lunedroid
./gradlew assembleDebug     # app/build/outputs/apk/debug/app-debug.apk
```
To connect Spotify, create your own free Spotify Developer app (Redirect URI: `http://127.0.0.1:8765/callback`) and paste its Client ID into LuneWin → Settings → Connections. No API keys are stored in the code.

### Tech stack
| | LuneWin | LuneDroid |
|---|---|---|
| Language | Python 3.12 | Kotlin |
| UI | PySide6 (QWebEngineView) + HTML/CSS/Canvas2D/WebGL2 | Jetpack Compose + Canvas + AGSL |
| Media | Windows SMTC (winrt) | MediaSession + NotificationListenerService |
| Audio | WASAPI loopback (pyaudiowpatch) + NumPy FFT | AudioPlaybackCapture / Visualizer |

### Credits
Lyrics data: [LRCLIB](https://lrclib.net) and [Better Lyrics](https://github.com/better-lyrics/api). Lyrics belong to their rights holders; this repository contains no lyric content.

---

## Lisans / License
[MIT](LICENSE)
