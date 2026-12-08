package com.vexkry.lunedroid.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.vexkry.lunedroid.LuneApp
import com.vexkry.lunedroid.audio.AudioSource
import com.vexkry.lunedroid.data.SceneId
import com.vexkry.lunedroid.data.SweepStyle
import com.vexkry.lunedroid.ui.scenes.AmoledScene
import com.vexkry.lunedroid.ui.scenes.ConstellationScene
import com.vexkry.lunedroid.ui.scenes.EditorialScene
import com.vexkry.lunedroid.ui.scenes.HighlighterScene
import com.vexkry.lunedroid.ui.scenes.SpectrumScene
import kotlin.math.abs

/** MainActivity'nin ekrana yansittigi izin durumu + istek eylemleri. */
class Perms(
    val notifAccess: Boolean, val postNotif: Boolean, val mic: Boolean, val overlay: Boolean,
    val openNotifAccess: () -> Unit, val askPostNotif: () -> Unit, val askMic: () -> Unit,
    val startCapture: () -> Unit, val stopCapture: () -> Unit, val openOverlay: () -> Unit, val toggleOverlay: () -> Unit,
    val overlayRunning: Boolean, val captureRunning: Boolean,
)

@Composable
fun LuneRoot(app: LuneApp, perms: Perms) {
    MaterialTheme(colorScheme = darkColorScheme(primary = Color(0xFFE4572E), background = Color.Black, surface = Color(0xFF141416))) {
        val media by app.media.state.collectAsStateWithLifecycle()
        val lyrics by app.lyrics.state.collectAsStateWithLifecycle()
        val settings by app.settings.state.collectAsStateWithLifecycle()
        // TEK merkezi kare saati: ekranin yenileme hizinda (120/144 Hz) ilerler; yalnizca cizimde okunur
        val frame = remember { mutableLongStateOf(0L) }
        val touch = remember { mutableLongStateOf(0L) }
        val lifecycleOwner = androidx.lifecycle.compose.LocalLifecycleOwner.current
        // Ekran kapali / uygulama arka planda: kare dongusu (Canvas + AGSL) tamamen durur
        LaunchedEffect(lifecycleOwner) {
            lifecycleOwner.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) { while (true) withFrameNanos { frame.longValue = it } }
        }
        var skipSetup by rememberSaveable { mutableStateOf(false) }
        var controls by remember { mutableStateOf(false) }
        var sheet by remember { mutableStateOf(false) }

        Box(Modifier.fillMaxSize().background(Color.Black)) {
            when {
                !perms.notifAccess || (!skipSetup && (!perms.mic || !perms.postNotif)) ->
                    SetupScreen(perms, onContinue = { skipSetup = true })
                !media.active -> IdleScreen { sheet = true }
                else -> {
                    val env = remember(media, lyrics, settings) { LuneEnv(frame, media, lyrics, settings, app.audio, touch) }
                    var drag by remember { mutableFloatStateOf(0f) }
                    Box(
                        Modifier.fillMaxSize()
                            .pointerInput(Unit) {
                                // dokun: sahne kontrolleri 3 sn gorunur | uzun bas: sahne/ofset/ayar paneli
                                detectTapGestures(onTap = { touch.longValue = android.os.SystemClock.uptimeMillis(); if (controls) controls = false },
                                    onLongPress = { controls = !controls })
                            }
                            .pointerInput(Unit) {
                                detectHorizontalDragGestures(onDragEnd = {
                                    if (abs(drag) > 120f) {
                                        val all = SceneId.entries
                                        app.settings.update { s -> s.copy(scene = all[(all.indexOf(s.scene) + (if (drag < 0) 1 else -1) + all.size) % all.size]) }
                                    }
                                    drag = 0f
                                }) { _, d -> drag += d }
                            }
                    ) {
                        Crossfade(settings.scene, animationSpec = tween(700), label = "scene") { sc ->
                            when (sc) {
                                SceneId.SPECTRUM -> SpectrumScene(env)
                                SceneId.EDITORIAL -> EditorialScene(env)
                                SceneId.CONSTELLATION -> ConstellationScene(env)
                                SceneId.HIGHLIGHTER -> HighlighterScene(env)
                                SceneId.AMOLED -> AmoledScene(env)
                            }
                        }
                        AnimatedVisibility(controls, enter = fadeIn(), exit = fadeOut()) {
                            ControlsOverlay(app, perms, onSettings = { sheet = true }, onClose = { controls = false })
                        }
                    }
                }
            }
            if (sheet) SettingsSheet(app, perms) { sheet = false }
        }
    }
}

@Composable
private fun IdleScreen(onSettings: () -> Unit) {
    Column(Modifier.fillMaxSize().systemBarsPadding().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        TickingText({ clockText() }, TextStyle(color = Color.White, fontSize = 92.sp, fontWeight = FontWeight.ExtraLight))
        TickingText({ dateText() }, TextStyle(color = Color.White.copy(alpha = 0.7f), fontSize = 18.sp))
        Spacer(Modifier.height(36.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).clip(RoundedCornerShape(50)).background(Color(0xFFE4572E)))
            Spacer(Modifier.width(10.dp))
            BasicText("MEDYA BEKLENİYOR", style = TextStyle(color = Color.White.copy(alpha = 0.55f), fontSize = 13.sp, letterSpacing = 3.sp))
        }
        Spacer(Modifier.height(10.dp))
        BasicText("Spotify, YouTube Music ya da tarayıcıda bir şarkı başlat", style = TextStyle(color = Color.White.copy(alpha = 0.35f), fontSize = 12.sp, textAlign = TextAlign.Center))
        Spacer(Modifier.height(28.dp))
        TextButton(onClick = onSettings) { Text("Ayarlar") }
    }
}

@Composable
private fun SetupScreen(p: Perms, onContinue: () -> Unit) {
    Column(Modifier.fillMaxSize().systemBarsPadding().verticalScroll(rememberScrollState()).padding(24.dp)) {
        BasicText("LuneDroid", style = TextStyle(color = Color.White, fontSize = 34.sp, fontWeight = FontWeight.Black))
        BasicText("Senkronize söz ve sese duyarlı sahneler. Başlamak için izinleri ver.", style = TextStyle(color = Color.White.copy(alpha = 0.6f), fontSize = 14.sp))
        Spacer(Modifier.height(24.dp))
        PermRow("1. Bildirim erişimi (zorunlu)", "Çalan şarkıyı ve konumu MediaSession'dan okumak için. Bildirim içerikleri okunmaz.", p.notifAccess, "Aç", p.openNotifAccess)
        PermRow("2. Bildirim izni", "Android 13+: ses yakalama ve kapsül servislerinin bildirimi için.", p.postNotif, "İzin ver", p.askPostNotif)
        PermRow("3. Mikrofon / ses kaydı izni", "Spektrum için zorunlu (AudioPlaybackCapture ve Visualizer bu izni ister). Mikrofon dinlenmez.", p.mic, "İzin ver", p.askMic)
        PermRow("4. Ekranın üstünde göster (isteğe bağlı)", "Yüzen söz kapsülü için.", p.overlay, "Aç", p.openOverlay)
        Spacer(Modifier.height(20.dp))
        Button(onClick = onContinue, enabled = p.notifAccess, modifier = Modifier.fillMaxWidth()) { Text(if (p.notifAccess) "Devam" else "Önce bildirim erişimini aç") }
    }
}

@Composable
private fun PermRow(title: String, desc: String, ok: Boolean, action: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 10.dp).clip(RoundedCornerShape(16.dp)).background(Color(0xFF141416)).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            BasicText(title, style = TextStyle(color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold))
            Spacer(Modifier.height(4.dp))
            BasicText(desc, style = TextStyle(color = Color.White.copy(alpha = 0.55f), fontSize = 12.sp))
        }
        Spacer(Modifier.width(12.dp))
        if (ok) BasicText("✓", style = TextStyle(color = Color(0xFF34C759), fontSize = 22.sp, fontWeight = FontWeight.Bold))
        else FilledTonalButton(onClick = onClick) { Text(action) }
    }
}

@Composable
private fun ControlsOverlay(app: LuneApp, p: Perms, onSettings: () -> Unit, onClose: () -> Unit) {
    val settings by app.settings.state.collectAsStateWithLifecycle()
    val lyr by app.lyrics.state.collectAsStateWithLifecycle()
    val src by app.audio.source.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f)).clickable(onClick = onClose)) {
        Column(Modifier.fillMaxWidth().systemBarsPadding().padding(16.dp)) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SceneId.entries.forEach { sc ->
                    FilterChip(selected = settings.scene == sc, onClick = { app.settings.update { it.copy(scene = sc) } }, label = { Text(sc.label) })
                }
            }
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().systemBarsPadding().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = { app.lyrics.nudgeOffset(-100) }) { Text("−100") }
                BasicText("Ofset ${if (lyr.songOffsetMs > 0) "+" else ""}${lyr.songOffsetMs} ms", style = TextStyle(color = Color.White, fontSize = 13.sp))
                OutlinedButton(onClick = { app.lyrics.nudgeOffset(100) }) { Text("+100") }
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AssistChip(onClick = { if (p.captureRunning) p.stopCapture() else p.startCapture() }, label = { Text(if (p.captureRunning) "Ses yakalamayı durdur" else "Ses yakala") })
                AssistChip(onClick = p.toggleOverlay, label = { Text(if (p.overlayRunning) "Kapsülü kapat" else "Kapsül") })
                AssistChip(onClick = onSettings, label = { Text("Ayarlar") })
                AssistChip(onClick = { app.lyrics.reportWrong() }, label = { Text("Yanlış söz") })
            }
            Spacer(Modifier.height(6.dp))
            BasicText("Ses: ${src.label}  ·  Kaydır: sahne  ·  Uzun bas: bu panel", style = TextStyle(color = Color.White.copy(alpha = 0.5f), fontSize = 11.sp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SettingsSheet(app: LuneApp, p: Perms, onDismiss: () -> Unit) {
    val s by app.settings.state.collectAsStateWithLifecycle()
    val lyr by app.lyrics.state.collectAsStateWithLifecycle()
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Color(0xFF141416)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 32.dp)) {
            Section("Sahne")
            SceneId.entries.forEach { sc -> RadioRow(sc.label, s.scene == sc) { app.settings.update { it.copy(scene = sc) } } }
            Section("Karaoke")
            SwitchRow("Sözleri yalnızca söylenince göster (önizleme yok)", s.strictReveal) { v -> app.settings.update { it.copy(strictReveal = v) } }
            SwitchRow("Editorial & Constellation: her zaman Whole-Word Focus", s.focusScenes) { v -> app.settings.update { it.copy(focusScenes = v) } }
            // Celiski yok: zorlama acikken ve aktif sahne Editorial/Constellation ise secim kilitli ve "Whole-Word Focus" isaretli gorunur
            val locked = s.focusScenes && (s.scene == SceneId.EDITORIAL || s.scene == SceneId.CONSTELLATION)
            val shown = if (locked) SweepStyle.FOCUS else s.sweep
            SweepStyle.entries.forEach { st -> RadioRow(st.label, shown == st, enabled = !locked) { app.settings.update { it.copy(sweep = st) } } }
            Text(
                if (locked) "Bu sahne Whole-Word Focus kullanıyor. Değiştirmek için yukarıdaki anahtarı kapat."
                else if (s.focusScenes) "Seçim diğer sahnelere uygulanır; Editorial ve Constellation Whole-Word Focus'ta kalır."
                else "Seçim tüm sahnelere uygulanır.",
                color = Color.White.copy(alpha = 0.5f), fontSize = 12.sp, modifier = Modifier.padding(start = 12.dp, bottom = 6.dp))
            SliderRow("Parlama", s.glow, 0f..1f, "${(s.glow * 100).toInt()}%") { v -> app.settings.update { it.copy(glow = v) } }
            SliderRow("Yazı boyutu", s.textScale, 0.7f..1.5f, "${(s.textScale * 100).toInt()}%") { v -> app.settings.update { it.copy(textScale = v) } }
            SliderRow("Global ofset", s.globalOffsetMs.toFloat(), -2000f..2000f, "${s.globalOffsetMs} ms") { v -> app.settings.update { it.copy(globalOffsetMs = (v / 50).toInt() * 50) } }
            SliderRow("Şarkı ofseti", lyr.songOffsetMs.toFloat(), -2000f..2000f, "${lyr.songOffsetMs} ms") { v -> app.lyrics.setOffset((v / 50).toInt() * 50) }
            Section("Sahne ayarları")
            SliderRow("Spektrum hassasiyeti", s.spectrumSensitivity, 0.4f..2.5f, "${(s.spectrumSensitivity * 100).toInt()}%") { v -> app.settings.update { it.copy(spectrumSensitivity = v) } }
            SwitchRow("Highlighter: albüm rengi (kapalı = #FFE600)", s.highlighterAlbum) { v -> app.settings.update { it.copy(highlighterAlbum = v) } }
            SwitchRow("AMOLED: dot-matrix saat", s.dotClock) { v -> app.settings.update { it.copy(dotClock = v) } }
            SwitchRow("Ekranı açık tut", s.keepScreenOn) { v -> app.settings.update { it.copy(keepScreenOn = v) } }
            Section("Ses ve izinler")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton(onClick = { if (p.captureRunning) p.stopCapture() else p.startCapture() }) { Text(if (p.captureRunning) "Yakalamayı durdur" else "Sistem sesini yakala") }
                if (!p.mic) OutlinedButton(onClick = p.askMic) { Text("Mikrofon izni") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = p.openNotifAccess) { Text("Bildirim erişimi") }
                OutlinedButton(onClick = if (p.overlay) p.toggleOverlay else p.openOverlay) { Text(if (!p.overlay) "Kapsül izni" else if (p.overlayRunning) "Kapsülü kapat" else "Kapsülü aç") }
            }
        }
    }
}

@Composable private fun Section(t: String) { Spacer(Modifier.height(18.dp)); Text(t.uppercase(java.util.Locale.forLanguageTag("tr")), color = Color.White.copy(alpha = 0.5f), fontSize = 11.sp, letterSpacing = 2.sp); Spacer(Modifier.height(6.dp)) }
@Composable private fun RadioRow(t: String, sel: Boolean, enabled: Boolean = true, on: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = on).padding(vertical = 2.dp).graphicsLayer { alpha = if (enabled) 1f else 0.45f },
        verticalAlignment = Alignment.CenterVertically) { RadioButton(sel, on, enabled = enabled); Text(t) }
}
@Composable private fun SwitchRow(t: String, v: Boolean, on: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) { Text(t, Modifier.weight(1f), fontSize = 14.sp); Switch(v, on) }
}
@Composable private fun SliderRow(t: String, v: Float, range: ClosedFloatingPointRange<Float>, label: String, on: (Float) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Row { Text(t, Modifier.weight(1f), fontSize = 14.sp); Text(label, color = Color.White.copy(alpha = 0.6f), fontSize = 13.sp) }
        Slider(v, on, valueRange = range)
    }
}
