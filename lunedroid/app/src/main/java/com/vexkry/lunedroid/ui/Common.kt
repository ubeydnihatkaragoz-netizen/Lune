package com.vexkry.lunedroid.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.vexkry.lunedroid.LuneApp
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextStyle
import kotlinx.coroutines.delay
import java.util.Calendar

@Composable
fun rememberArt(bmp: Bitmap?): ImageBitmap? = remember(bmp) { bmp?.asImageBitmap() }

@Composable
fun AlbumArt(art: ImageBitmap?, size: Dp, modifier: Modifier = Modifier, round: Boolean = false, fallback: Color = Color(0xFF1C1C1E)) {
    val shape = if (round) CircleShape else androidx.compose.foundation.shape.RoundedCornerShape(size * 0.18f)
    Box(modifier.size(size).clip(shape).background(fallback), contentAlignment = Alignment.Center) {
        if (art != null) Image(art, null, Modifier.size(size), contentScale = ContentScale.Crop)
    }
}

/** Gercek MediaSession komutlari: Onceki / Oynat-Duraklat / Sonraki. */
@Composable
fun Transport(playing: Boolean, modifier: Modifier = Modifier, tint: Color = Color.White, big: Dp = 58.dp, small: Dp = 44.dp, mainBg: Color = Color.White, mainFg: Color = Color.Black) {
    val media = LuneApp.instance.media
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(18.dp), verticalAlignment = Alignment.CenterVertically) {
        IconBtn(small, Color.White.copy(alpha = 0.10f), { media.previous() }) { drawPrev(tint) }
        IconBtn(big, mainBg, { media.playPause() }) { if (playing) drawPause(mainFg) else drawPlay(mainFg) }
        IconBtn(small, Color.White.copy(alpha = 0.10f), { media.next() }) { drawNext(tint) }
    }
}

@Composable
fun IconBtn(size: Dp, bg: Color, onClick: () -> Unit, icon: DrawScope.() -> Unit) {
    Box(Modifier.size(size).clip(CircleShape).background(bg).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(size * 0.42f)) { icon() }
    }
}

fun DrawScope.drawPlay(c: Color) { drawPath(Path().apply { moveTo(size.width * 0.18f, 0f); lineTo(size.width, size.height / 2); lineTo(size.width * 0.18f, size.height); close() }, c) }
fun DrawScope.drawPause(c: Color) {
    val w = size.width * 0.3f
    drawRect(c, Offset(size.width * 0.1f, 0f), androidx.compose.ui.geometry.Size(w, size.height))
    drawRect(c, Offset(size.width * 0.6f, 0f), androidx.compose.ui.geometry.Size(w, size.height))
}
fun DrawScope.drawNext(c: Color) {
    drawPath(Path().apply { moveTo(0f, 0f); lineTo(size.width * 0.72f, size.height / 2); lineTo(0f, size.height); close() }, c)
    drawRect(c, Offset(size.width * 0.78f, 0f), androidx.compose.ui.geometry.Size(size.width * 0.18f, size.height))
}
fun DrawScope.drawPrev(c: Color) {
    drawPath(Path().apply { moveTo(size.width, 0f); lineTo(size.width * 0.28f, size.height / 2); lineTo(size.width, size.height); close() }, c)
    drawRect(c, Offset(size.width * 0.04f, 0f), androidx.compose.ui.geometry.Size(size.width * 0.18f, size.height))
}

fun clockText(withSeconds: Boolean = false): String {
    val c = Calendar.getInstance()
    val hm = "%02d:%02d".format(c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE))
    return if (withSeconds) hm + ":%02d".format(c.get(Calendar.SECOND)) else hm
}

fun dateText(): String = java.text.SimpleDateFormat("d MMMM EEEE", java.util.Locale("tr")).format(java.util.Date())

private val GLYPH = mapOf(
    '0' to arrayOf("01110", "10001", "10011", "10101", "11001", "10001", "01110"), '1' to arrayOf("00100", "01100", "00100", "00100", "00100", "00100", "01110"),
    '2' to arrayOf("01110", "10001", "00001", "00010", "00100", "01000", "11111"), '3' to arrayOf("11110", "00001", "00001", "01110", "00001", "00001", "11110"),
    '4' to arrayOf("00010", "00110", "01010", "10010", "11111", "00010", "00010"), '5' to arrayOf("11111", "10000", "11110", "00001", "00001", "10001", "01110"),
    '6' to arrayOf("00110", "01000", "10000", "11110", "10001", "10001", "01110"), '7' to arrayOf("11111", "00001", "00010", "00100", "01000", "01000", "01000"),
    '8' to arrayOf("01110", "10001", "10001", "01110", "10001", "10001", "01110"), '9' to arrayOf("01110", "10001", "10001", "01111", "00001", "00010", "01100"),
    ':' to arrayOf("0", "0", "1", "0", "1", "0", "0"),
)

/** Nokta vuruslu (dot-matrix) dijital saat; iki nokta sinyal-turuncu. */
fun DrawScope.drawDotClock(text: String, on: Color = Color.White, offC: Color = Color(0xFF151515), accent: Color = Color(0xFFE4572E)) {
    var cols = -1; for (ch in text) cols += (GLYPH[ch]?.get(0)?.length ?: 0) + 1
    val cell = minOf(size.width / cols, size.height / 7f); val r = cell * 0.34f
    var x0 = (size.width - cell * cols) / 2; val y0 = (size.height - cell * 7) / 2
    for (ch in text) {
        val g = GLYPH[ch] ?: continue; val gw = g[0].length
        for (ry in 0 until 7) for (rx in 0 until gw) {
            val lit = g[ry][rx] == '1'
            val col = if (ch == ':') (if (lit) accent else offC) else if (lit) on else offC
            drawCircle(col, r, Offset(x0 + (rx + 0.5f) * cell, y0 + (ry + 0.5f) * cell))
        }
        x0 += (gw + 1) * cell
    }
}

fun fmtTime(ms: Long): String { val s = (ms / 1000).coerceAtLeast(0); return "%d:%02d".format(s / 60, s % 60) }

/** Saniyede bir guncellenen metin (saat/tarih): yalnizca kendisi recompose olur. */
@Composable
fun TickingText(text: () -> String, style: TextStyle, modifier: Modifier = Modifier) {
    var s by remember { mutableStateOf(text()) }
    LaunchedEffect(Unit) { while (true) { s = text(); delay(1000 - System.currentTimeMillis() % 1000) } }
    BasicText(s, modifier, style)
}

/** Cizim asamasinda adimlanan basit yay (kritik sonumlemeye yakin). Ayirma yapmaz. */
class Spring1(var x: Float = 0f, private val k: Float = 300f, private val z: Float = 0.78f) {
    var v = 0f; var to = x
    fun snap(p: Float) { x = p; to = p; v = 0f }
    fun step(dt: Float) {
        val c = 2f * kotlin.math.sqrt(k) * z
        v += (-k * (x - to) - c * v) * dt; x += v * dt
    }
}

/** Ince ilerleme cubugu: konum her karede cizimde okunur. */
@Composable
fun ProgressLine(env: LuneEnv, color: Color, track: Color, modifier: Modifier) {
    Canvas(modifier) {
        val d = env.media.durationMs
        val f = if (d > 0) (env.positionMs().toFloat() / d).coerceIn(0f, 1f) else 0f
        drawRect(track)
        drawRect(color, size = androidx.compose.ui.geometry.Size(size.width * f, size.height))
    }
}

/**
 * Locale guvenli buyuk/kucuk harf. Parametresiz uppercase()/lowercase() KULLANILMAZ (Turkce cihazda "ANİMAL", "what ı feel" olur).
 * Kural: satirda Turkceye ozgu harf (ğ ş ı İ) varsa tr; sarki Turkce ise ve satirda Ingilizce ipucu yoksa tr; aksi halde Locale.ROOT.
 */
object Caps {
    private val TR = java.util.Locale.forLanguageTag("tr")
    private val TR_STRONG = Regex("[ğĞşŞıİ]")
    private val TR_SOFT = Regex("[çÇöÖüÜ]")
    private val EN_HINT = Regex("""\b(the|you|your|and|i'm|i|my|me|love|baby|oh|yeah|we|it's|don't|never|night|feel|know|just|like)\b""", RegexOption.IGNORE_CASE)

    fun isTurkishSong(texts: Sequence<String>): Boolean {
        var tr = 0; var n = 0
        for (t in texts) { if (t.isBlank()) continue; n++; if (TR_STRONG.containsMatchIn(t) || TR_SOFT.containsMatchIn(t)) tr++ }
        return n > 0 && tr * 3 >= n
    }
    fun localeFor(text: String, songTr: Boolean = false): java.util.Locale = when {
        TR_STRONG.containsMatchIn(text) -> TR
        EN_HINT.containsMatchIn(text) -> java.util.Locale.ROOT
        songTr || TR_SOFT.containsMatchIn(text) -> TR
        else -> java.util.Locale.ROOT
    }
    fun upper(text: String, songTr: Boolean = false): String = text.uppercase(localeFor(text, songTr))
    fun lower(text: String, songTr: Boolean = false): String = text.lowercase(localeFor(text, songTr))
}
