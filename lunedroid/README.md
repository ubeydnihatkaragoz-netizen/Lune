# LuneDroid 4.2.0

LuneWin'in Android sürümü: senkronize karaoke sözler + sese duyarlı sahneler (Kotlin, Jetpack Compose).

## Derleme
- Android Studio: klasörü aç → Run. (JDK 17+; AGP 8.13.2, Gradle 8.14.3, Kotlin 2.2.21, compileSdk 36, minSdk 29)
- CLI (Windows): `gradlew.bat assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`
- CLI: `./gradlew assembleRelease` → `app/build/outputs/apk/release/app-release.apk` (debug anahtarıyla imzalı)
- Telefona kurulum: `adb install -r app-release.apk` ya da APK'yı telefonda açıp "Bilinmeyen kaynaklar" iznini ver.
- Birim testleri: `./gradlew testDebugUnitTest`

## İzinler (ilk açılışta adım adım istenir)
| İzin | Neden |
|---|---|
| Bildirim erişimi (NotificationListenerService) | MediaSessionManager.getActiveSessions() için zorunlu |
| POST_NOTIFICATIONS (13+) | Ön plan servis bildirimleri |
| RECORD_AUDIO | AudioPlaybackCapture ve Visualizer yedeği bunu ister (mikrofon dinlenmez) |
| MediaProjection onayı | "Ses yakala" ile sistem/medya sesi (USAGE_MEDIA/GAME/UNKNOWN) |
| SYSTEM_ALERT_WINDOW | Yüzen söz kapsülü |

## Yapı
- `media/` MediaTracker (oturum seçimi, ms enterpolasyon, komutlar), MediaListenerService
- `audio/` Fft (radix-2), AudioEngine (64 log bant + sub/mid/high, asimetrik EMA, 0.03 taban), AudioCaptureService
- `lyrics/` LRC/Enhanced LRC ayrıştırıcı, başlık temizleyici, lrclib 3 aşamalı arama, SQLite önbellek + şarkı ofseti
- `karaoke/` zamanlama (kelime / hece ağırlıklı, 6500 ms tavan). Stiller: **Whole-Word Focus** (aktif kelime tek parça yanar), **Smooth Sweep**, Line Fade
- `ui/` tek merkezi kare saati (yalnızca çizimde okunur), KaraokeText, 5 sahne (Editorial Ripple, Constellation Starlight, Circular Spectrum, Pure AMOLED, Highlighter), kurulum/kontroller/ayarlar
- `overlay/` OverlayService + CapsuleView (Choreographer ile çizim)

## 1.1.0
- Whole-Word Focus / Smooth Sweep ayrımı (Editorial & Constellation varsayılan Focus; ayarlardan kapatılabilir)
- Editorial Ripple: italik serif bağlaçlar + kalın büyük harf ana kelimeler, sağ altta basla halka yayan kapak
- Constellation Starlight: çarpışmasız büyüyen yıldız düğümleri, önceki yıldızdan uzanan parlak çizgi, soluk iz

## 4.0.0 (Stüdyo Kalitesi)
- UnifiedLyricsModel (richsync / wordsync / linesync / plain) + saf Kotlin TTML ayrıştırıcı
- Söz zinciri: SQLite önbellek → Better Lyrics (TTML, anahtarsız; 401/404'te sessiz geçiş) → LRCLIB (5 sn timeout, 429 Retry-After + üstel geri çekilme, UA LuneDroid/4.0)
- Drift-corrected PlaybackClock: <20 ms dokunma, 20–50 yumuşak, 50–150 hızlı lerp, >150 seek
- Editorial Ripple v2: sıfır blur, 3–5 kelimelik tek satır öbek akışı, gizli kontroller (dokun: 3 sn, uzun bas: panel), büyük kapak + aura + 3–4 halka
- Locale güvenliği: Caps (Locale.ROOT / tr sezgisi) → İngilizce sözlerde İ/ı yok
- Ayarlar: Whole-Word Focus zorlaması açıkken Karaoke seçimi kilitli ve açıklamalı
- Android 13+ AGSL akışkan arka plan (Editorial + Spectrum), API < 33 gradyan yedeği; uygulama görünmezken kare döngüsü durur
- Android 14+ MediaProjection: tek kullanımlık token, idempotent temizlik (onStop / STOP / onDestroy)
- Kinetic Highlighter: inverted neon kenar ışığı

---

# LuneDroid (English)

Android version of LuneWin: word-synced karaoke lyrics and audio-reactive scenes (Kotlin, Jetpack Compose).

## Build
- Android Studio: open the folder → Run.
- CLI: `./gradlew assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`

## Permissions
- **Notification access:** reads the active media session (title, artist, position, controls). On Android 13+ sideloaded apps may need *Allow restricted settings* in the app info menu first.
- **Screen/audio capture (optional):** analyzes system audio for the visuals (AudioPlaybackCapture). If denied, the Visualizer fallback is used.
- **Display over other apps (optional):** floating lyrics capsule.

## Highlights
- Lyrics chain: SQLite cache → Better Lyrics (TTML) → LRCLIB, majority-vote version picking, "Wrong lyrics" button.
- Drift-corrected playback clock, Strict Real-Time Reveal, Whole-Word Focus / Smooth Sweep.
- Scenes: Editorial Ripple v2, Constellation, Circular Halo Spectrum, Kinetic Highlighter, Pure AMOLED; AGSL fluid background on Android 13+.
