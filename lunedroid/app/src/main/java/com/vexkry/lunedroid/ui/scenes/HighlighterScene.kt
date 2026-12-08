package com.vexkry.lunedroid.ui.scenes

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.vexkry.lunedroid.ui.*
import kotlin.math.max
import kotlin.math.min

/**
 * Sahne 3 - Highlighter Box: ekrani dolduran ultra kalin metin hazir soluk siluet;
 * fosforlu kutu yay fizigiyle (konum + genislik/yukseklik) kelimeden kelimeye kayar, altindaki kelime saf siyaha doner.
 */
@Composable
fun HighlighterScene(env: LuneEnv) {
    val idx by rememberLineIndex(env)
    val line = remember(idx, env.lyricsState, env.style, env.media.trackKey) { env.kline(idx) }
    val next = remember(idx, env.lyricsState) { env.nextText(idx) }
    val measurer = rememberTextMeasurer(cacheSize = 4)
    val boxColor = if (env.settings.highlighterAlbum) env.primary else Color(0xFFFFE600)
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        // saf siyah zemin + ekran kenarinda ince neon cerceve
        Canvas(Modifier.fillMaxSize()) { drawRect(boxColor.copy(alpha = 0.35f), style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx())) }
        val maxW = (constraints.maxWidth * 0.88f).toInt(); val maxH = (constraints.maxHeight * 0.6f).toInt()
        val style = TextStyle(fontWeight = FontWeight.Black, letterSpacing = (-0.04).em, lineHeight = 1.04.em, color = Color.White)
        val scale = env.settings.textScale
        val layout = remember(line.key, line.text, maxW, maxH, scale) { fitLayout(measurer, line.text, style, maxW, maxH, 30f * scale, 118f * scale) }
        val nextLayout = remember(next, layout) {
            measurer.measure(next, style.copy(fontSize = layout.layoutInput.style.fontSize * 0.5f), maxLines = 2, overflow = TextOverflow.Ellipsis, constraints = Constraints(maxWidth = maxW))
        }
        val sx = remember { Spring1() }; val sy = remember { Spring1() }; val sw = remember { Spring1() }; val sh = remember { Spring1() }
        val so = remember { Spring1(0f, 200f, 1f) }
        val last = remember { longArrayOf(0L, -2L, 0L) }   // [son kare ns, son kelime, satir anahtari hash]
        Canvas(Modifier.fillMaxSize()) {
            val now = env.frame.value
            val dt = if (last[0] == 0L) 0.016f else ((now - last[0]) / 1e9f).coerceIn(0f, 0.05f)
            last[0] = now
            val ms = env.lyricMs()
            val gap = 18.dp.toPx()
            val origin = Offset((size.width - layout.size.width) / 2f, (size.height - layout.size.height - gap - nextLayout.size.height) / 2f)
            val ci = line.activeWord(ms)
            val pad = layout.layoutInput.style.fontSize.toPx() * 0.12f
            if (last[2] != line.key.hashCode().toLong()) { last[2] = line.key.hashCode().toLong(); last[1] = -2 }
            if (ci >= 0 && !line.gap && line.words.isNotEmpty()) {
                val w = line.words[ci]
                val b0 = layout.getBoundingBox(w.start); val b1 = layout.getBoundingBox((w.end - 1).coerceAtLeast(w.start))
                val l = min(b0.left, b1.left) - pad; val t = min(b0.top, b1.top) + pad * 0.3f
                val r = max(b0.right, b1.right) + pad; val b = max(b0.bottom, b1.bottom) - pad * 0.3f
                sx.to = l; sy.to = t; sw.to = r - l; sh.to = b - t; so.to = 1f
                if (so.x < 0.05f) { sx.snap(l); sy.snap(t); sw.snap((r - l) * 0.4f); sh.snap(b - t) }
                last[1] = ci.toLong()
            } else so.to = 0f
            sx.step(dt); sy.step(dt); sw.step(dt); sh.step(dt); so.step(dt)
            val alpha = so.x.coerceIn(0f, 1f)
            if (alpha > 0.01f) {
                // Inverted neon: kutunun etrafinda katmanli neon kenar isigi
                val bo = Offset(origin.x + sx.x, origin.y + sy.x); val bs = Size(max(0f, sw.x), max(0f, sh.x))
                for (k in 3 downTo 1) {
                    val g = k * 5.dp.toPx()
                    drawRoundRect(boxColor.copy(alpha = alpha * 0.10f * (4 - k)), Offset(bo.x - g, bo.y - g), Size(bs.width + 2 * g, bs.height + 2 * g), CornerRadius(pad * 0.6f + g))
                }
                drawRoundRect(boxColor.copy(alpha = alpha), bo, bs, CornerRadius(pad * 0.6f))
            }
            val strict = env.settings.strictReveal
            if (!strict) drawText(layout, color = Color.White.copy(alpha = 0.2f), topLeft = origin)
            if (ci >= 0 && line.words.isNotEmpty()) {
                val w = line.words[ci]
                val row = layout.getLineForOffset(w.start)
                val x0 = layout.getHorizontalPosition(w.start, true)
                // gecmis kelimeler hafif aydinlik
                for (rr in 0..row) {
                    val top = origin.y + layout.getLineTop(rr); val bot = origin.y + layout.getLineBottom(rr)
                    val right = if (rr < row) origin.x + layout.size.width + 40f else origin.x + x0
                    clipRect(origin.x - 40f, top, right, bot) { drawText(layout, color = Color.White.copy(alpha = 0.66f), topLeft = origin) }
                }
                // strict: aktif kelime yalnizca kendi zamaninda gorunur (kutu henuz yetismediyse beyaz)
                if (strict && !line.gap) {
                    val x1w = layout.getHorizontalPosition((w.end).coerceAtMost(line.text.length), true).let { if (it < x0) layout.getLineRight(row) else it }
                    clipRect(origin.x + x0 - 2f, origin.y + layout.getLineTop(row), origin.x + x1w + 2f, origin.y + layout.getLineBottom(row)) { drawText(layout, color = Color.White, topLeft = origin) }
                }
                // kutunun altindaki aktif kelime saf siyah
                if (!line.gap) clipRect(origin.x + sx.x, origin.y + sy.x, origin.x + sx.x + sw.x, origin.y + sy.x + sh.x) {
                    drawText(layout, color = Color.Black, topLeft = origin)
                }
            }
            drawText(nextLayout, color = Color.White.copy(alpha = 0.13f), topLeft = Offset(origin.x, origin.y + layout.size.height + gap))
        }
        BasicText(env.media.title + "  ·  " + env.media.artist, Modifier.align(androidx.compose.ui.Alignment.BottomStart).systemBarsPadding().padding(22.dp),
            style = TextStyle(color = Color.White.copy(alpha = 0.5f), fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
