package com.vexkry.lunedroid.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.sp
import com.vexkry.lunedroid.data.SweepStyle
import com.vexkry.lunedroid.karaoke.KLine

/** Kutuya sigan en buyuk yazi boyutu (ikili arama). Yalnizca satir/olcu degisince cagrilir. */
fun fitLayout(m: TextMeasurer, text: String, style: TextStyle, maxW: Int, maxH: Int, minSp: Float, maxSp: Float): TextLayoutResult =
    fitLayout(m, AnnotatedString(text), style, maxW, maxH, minSp, maxSp)

fun fitLayout(m: TextMeasurer, text: AnnotatedString, style: TextStyle, maxW: Int, maxH: Int, minSp: Float, maxSp: Float): TextLayoutResult {
    fun measure(sp: Float) = m.measure(text, style.copy(fontSize = sp.sp), constraints = Constraints(maxWidth = maxW.coerceAtLeast(1)))
    var lo = minSp; var hi = maxSp
    var best = measure(lo)
    if (maxH <= 0 || maxH == Constraints.Infinity) return measure(maxSp)
    repeat(8) {
        val mid = (lo + hi) / 2f
        val r = measure(mid)
        if (r.size.height <= maxH) { best = r; lo = mid } else hi = mid
    }
    return best
}

/**
 * Whole-Word Focus icin kelime yollari onbellegi. Yol nesneleri satir basina bir kez uretilir;
 * "sung" yolu yalnizca aktif kelime degistiginde yeniden kurulur. Kare basina ayirma yok.
 */
class WordPaths(private val layout: TextLayoutResult, private val line: KLine) {
    private val paths = arrayOfNulls<Path>(line.words.size)
    private var sungFor = -1
    private val sung = Path()
    fun word(i: Int): Path = paths[i] ?: run {
        val w = line.words[i]
        val n = layout.layoutInput.text.length
        layout.getPathForRange(w.start.coerceIn(0, n), w.end.coerceIn(0, n)).also { paths[i] = it }
    }
    fun sungBefore(ci: Int): Path {
        if (ci != sungFor) { sung.reset(); for (i in 0 until ci) sung.addPath(word(i)); sungFor = ci }
        return sung
    }
    fun matches(l: TextLayoutResult, k: KLine) = l === layout && k === line
}

/**
 * Uc vurgu stili:
 *  - FOCUS (Whole-Word Focus): metin bastan soluk; aktif kelime TEK PARCA halinde ~140 ms'de tam parlakliga cikar,
 *    sonraki kelime baslayana kadar yanik kalir; soylenmis kelimeler yari parlak kalir. Harf harf yazma yok.
 *  - SWEEP (Smooth Sweep): parlak katman yazili harflerin USTUNDEN yumusak uclu (%6) gradyanla soldan saga kayar.
 *  - FADE: satir toptan yanar.
 * Kare zamani yalnizca cizimde okunur (recomposition yok).
 */
fun DrawScope.drawKaraoke(
    layout: TextLayoutResult, line: KLine, ms: Long, style: SweepStyle,
    on: Color, off: Color, glow: Color, glowAmount: Float, topLeft: Offset = Offset.Zero,
    paths: WordPaths? = null, sungAlpha: Float = 0.55f, strict: Boolean = false,
) {
    if (strict) { drawStrict(layout, line, ms, style, on, glow, glowAmount, topLeft, paths); return }
    drawText(layout, color = off, topLeft = topLeft)
    if (line.words.isEmpty()) return
    val shadow = if (glowAmount > 0.01f) Shadow(glow, Offset.Zero, 22f * glowAmount * density / 2.6f) else null
    when (style) {
        SweepStyle.FADE -> {
            val a = line.progress(0, ms).takeIf { line.activeWord(ms) >= 0 } ?: 0f
            if (a > 0f) drawText(layout, color = on, topLeft = topLeft, alpha = a, shadow = shadow)
        }
        SweepStyle.FOCUS -> {
            val ci = line.activeWord(ms)
            if (ci < 0) return
            val wp = paths ?: WordPaths(layout, line)
            val w = line.words[ci]
            val a = ((ms - w.t) / 140f).coerceIn(0f, 1f)
            val eased = 1f - (1f - a) * (1f - a) * (1f - a)
            translate(topLeft.x, topLeft.y) {
                if (ci > 0) clipPath(wp.sungBefore(ci)) { drawText(layout, color = on, alpha = sungAlpha) }
                clipPath(wp.word(ci)) { drawText(layout, color = on, alpha = 0.3f + 0.7f * eased, shadow = shadow) }
            }
        }
        SweepStyle.SWEEP -> drawSweep(layout, line, ms, on, shadow, topLeft)
    }
}

/**
 * Strict Real-Time Reveal: zamani gelmemis (t > ms) hicbir kelime cizilmez (soluk/bulanik/yer tutucu yok).
 * Gecmis kelimeler 0.6 ile hafif soner, aktif kelime tam parlak (Sweep'te isik kelimenin ustunden akar).
 * Duz metin (zamansiz durum yazisi) tamamen gosterilir.
 */
private fun DrawScope.drawStrict(layout: TextLayoutResult, line: KLine, ms: Long, style: SweepStyle, on: Color, glow: Color, glowAmount: Float, topLeft: Offset, paths: WordPaths?) {
    if (line.words.isEmpty()) return
    if (line.words.size == 1 && line.words[0].t < -1_000_000_000L) { drawText(layout, color = on, topLeft = topLeft); return }   // still()
    val shadow = if (glowAmount > 0.01f) Shadow(glow, Offset.Zero, 22f * glowAmount * density / 2.6f) else null
    if (style == SweepStyle.FADE) {
        if (line.activeWord(ms) < 0) return
        drawText(layout, color = on, topLeft = topLeft, alpha = line.progress(0, ms), shadow = shadow); return
    }
    val ci = line.activeWord(ms)
    if (ci < 0) return
    val wp = paths ?: WordPaths(layout, line)
    val w = line.words[ci]
    translate(topLeft.x, topLeft.y) {
        if (ci > 0) clipPath(wp.sungBefore(ci)) { drawText(layout, color = on, alpha = 0.6f) }
        clipPath(wp.word(ci)) {
            if (style == SweepStyle.FOCUS) {
                val a = ((ms - w.t) / 140f).coerceIn(0f, 1f)
                drawText(layout, color = on, alpha = 0.3f + 0.7f * (1f - (1f - a) * (1f - a) * (1f - a)), shadow = shadow)
            } else {
                // Smooth Sweep: kelime gorunur olur (0.35), isik ustunden soldan saga akar
                drawText(layout, color = on, alpha = 0.35f)
                val n = layout.layoutInput.text.length
                val x0 = layout.getHorizontalPosition(w.start.coerceIn(0, n), true)
                val row = layout.getLineForOffset(w.start.coerceIn(0, n))
                val x1 = layout.getHorizontalPosition(w.end.coerceIn(0, n), true).let { if (it < x0) layout.getLineRight(row) else it }
                val litX = x0 + (x1 - x0) * line.progress(ci, ms)
                clipRect(0f, 0f, litX, size.height + layout.size.height) { drawText(layout, color = on, shadow = shadow) }
            }
        }
    }
}

private fun DrawScope.drawSweep(layout: TextLayoutResult, line: KLine, ms: Long, on: Color, shadow: Shadow?, topLeft: Offset) {
    val ci = line.activeWord(ms)
    if (ci < 0) return
    val w = line.words[ci]
    val p = line.progress(ci, ms)
    val n = layout.layoutInput.text.length
    val row = layout.getLineForOffset(w.start.coerceIn(0, n))
    val x0 = layout.getHorizontalPosition(w.start.coerceIn(0, n), true)
    val x1 = layout.getHorizontalPosition(w.end.coerceIn(0, n), true).let { if (it < x0) layout.getLineRight(row) else it }
    val litX = x0 + (x1 - x0) * p
    val width = layout.size.width.toFloat()
    val soft = (width * 0.06f).coerceIn(10f * density, 40f * density)
    for (r in 0..row) {
        val top = topLeft.y + layout.getLineTop(r)
        val bottom = topLeft.y + layout.getLineBottom(r)
        if (r < row) {
            clipRect(topLeft.x - 40f, top, topLeft.x + width + 40f, bottom) { drawText(layout, color = on, topLeft = topLeft, shadow = shadow) }
        } else {
            val solidEnd = topLeft.x + litX - soft / 2
            if (solidEnd > topLeft.x - 40f) clipRect(topLeft.x - 40f, top, solidEnd, bottom) { drawText(layout, color = on, topLeft = topLeft, shadow = shadow) }
            val a = solidEnd.coerceAtLeast(topLeft.x - 40f)
            val b = topLeft.x + litX + soft / 2
            if (b > a) clipRect(a, top, b, bottom) {
                drawText(layout, brush = Brush.horizontalGradient(0f to on, 1f to on.copy(alpha = 0f), startX = a, endX = b), topLeft = topLeft)
            }
        }
    }
}

/** Kutuya otomatik sigan karaoke satiri. [annotated] verilirse (karma tipografi) metin onunla olculur. */
@Composable
fun KaraokeText(
    env: LuneEnv, line: KLine, style: TextStyle, modifier: Modifier = Modifier,
    on: Color = Color.White, off: Color = Color.White.copy(alpha = 0.22f), glow: Color = env.primary,
    minSp: Float = 18f, maxSp: Float = 64f, glowAmount: Float? = null, annotated: AnnotatedString? = null,
) {
    val measurer = rememberTextMeasurer(cacheSize = 4)
    BoxWithConstraints(modifier) {
        val maxW = constraints.maxWidth; val maxH = constraints.maxHeight
        val scale = env.settings.textScale
        val layout = remember(line.key, line.text, annotated, maxW, maxH, style, scale) {
            fitLayout(measurer, annotated ?: AnnotatedString(line.text), style, maxW, maxH, minSp * scale, maxSp * scale)
        }
        val paths = remember(layout, line) { WordPaths(layout, line) }
        val d = LocalDensity.current
        val sz = with(d) { androidx.compose.ui.unit.DpSize(layout.size.width.toDp(), layout.size.height.toDp()) }
        val sweep = env.style; val glowAmt = glowAmount ?: env.settings.glow
        Canvas(Modifier.requiredSize(sz)) {
            drawKaraoke(layout, line, env.lyricMs(), sweep, on, off, glow, glowAmt, paths = paths, strict = env.settings.strictReveal)
        }
    }
}
