package com.vexkry.lunedroid.ui.scenes

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.vexkry.lunedroid.karaoke.KLine
import com.vexkry.lunedroid.ui.*
import kotlin.math.sin

/** Bir satirin yildiz haritasi: kelime olculeri + carpismasiz konumlar (satir ve ekran boyutu basina bir kez). */
private class StarMap(val line: KLine, val words: List<TextLayoutResult>, val pos: Array<Offset>)

private fun buildMap(m: TextMeasurer, line: KLine, style: TextStyle, w: Float, h: Float, pad: Float): StarMap {
    val words = line.words.map { kw ->
        val t = line.text.substring(kw.start.coerceIn(0, line.text.length), kw.end.coerceIn(0, line.text.length))
        m.measure(t, style)
    }
    val rnd = java.util.Random(line.key.hashCode().toLong())
    val placed = ArrayList<Rect>()
    val area = Rect(pad, pad * 1.6f, w - pad, h - pad * 2.6f)
    var prev = Offset(area.left + area.width * 0.25f, area.center.y)
    val pos = Array(words.size) { i ->
        // Buyuk (aktif) olcude kapladigi kutu; onceki yildizin yakininda, kimseyle carpismayan ilk aday
        val ww = words[i].size.width.toFloat(); val hh = words[i].size.height.toFloat()
        var best: Offset? = null; var bestScore = Float.MAX_VALUE
        repeat(40) { k ->
            val spread = 0.35f + k * 0.03f
            val cx = (prev.x + (rnd.nextFloat() - 0.35f) * area.width * spread).coerceIn(area.left + ww / 2, (area.right - ww / 2).coerceAtLeast(area.left + ww / 2))
            val cy = (prev.y + (rnd.nextFloat() - 0.5f) * area.height * spread).coerceIn(area.top + hh / 2, (area.bottom - hh / 2).coerceAtLeast(area.top + hh / 2))
            val r = Rect(cx - ww / 2 - pad * 0.3f, cy - hh / 2 - pad * 0.2f, cx + ww / 2 + pad * 0.3f, cy + hh / 2 + pad * 0.2f)
            val overlap = placed.sumOf { o -> if (o.overlaps(r)) o.intersect(r).let { (it.width * it.height).toDouble() } else 0.0 }.toFloat()
            val dist = (Offset(cx, cy) - prev).getDistance()
            val score = overlap * 10f + dist * 0.2f
            if (score < bestScore) { bestScore = score; best = Offset(cx, cy) }
            if (overlap == 0f && k > 6) return@repeat
        }
        val p = best!!
        placed += Rect(p.x - ww / 2, p.y - hh / 2, p.x + ww / 2, p.y + hh / 2)
        prev = p; p
    }
    return StarMap(line, words, pos)
}

/**
 * Sahne 2 - Constellation Starlight (Whole-Word Focus): her kelime soylendigi an carpismasiz bir yildiz dugumu olarak
 * dogar ve buyur; onceki yildizdan parlayan ince bir cizgi uzanir. Aktif kelime buyuk ve parlak, eskiler kucuk/soluk iz.
 */
@Composable
fun ConstellationScene(env: LuneEnv) {
    val idx by rememberLineIndex(env)
    val line = remember(idx, env.lyricsState, env.style, env.media.trackKey) { env.kline(idx) }
    val prevLine = remember(idx, env.lyricsState, env.style, env.media.trackKey) { if (env.synced && idx > 0) env.kline(idx - 1) else null }
    val measurer = rememberTextMeasurer(cacheSize = 64)
    val scale = env.settings.textScale
    val style = remember(scale) { TextStyle(color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = (46f * scale).sp, letterSpacing = (-0.01).em) }
    val cache = remember { arrayOfNulls<StarMap>(2) }
    val stars = remember { Starfield(140) }
    Box(Modifier.fillMaxSize().background(Color.Black)
        .background(Brush.radialGradient(listOf(env.primary.copy(alpha = 0.16f), Color.Transparent), radius = 1600f))) {
        Canvas(Modifier.fillMaxSize()) {
            val ms = env.lyricMs()
            val now = env.frame.value / 1_000_000L
            stars.draw(this, now, env.audio.mid, env.primary)
            val pad = 28.dp.toPx()
            fun mapFor(l: KLine, slot: Int): StarMap {
                val c = cache[slot]
                if (c != null && c.line === l) return c
                return buildMap(measurer, l, style, size.width, size.height, pad).also { cache[slot] = it }
            }
            // onceki satir: satir degisince 700 ms'de soner
            if (prevLine != null && line.words.isNotEmpty()) {
                val fade = 1f - ((ms - line.words[0].t) / 700f).coerceIn(0f, 1f)
                if (fade > 0f) drawLine(mapFor(prevLine, 1), Long.MAX_VALUE / 4, fade * 0.6f, env.primary)
            }
            if (line.gap || line.words.isEmpty()) return@Canvas
            drawLine(mapFor(line, 0), ms, 1f, env.primary)
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().systemBarsPadding().padding(horizontal = 24.dp, vertical = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    BasicText(env.media.title, style = TextStyle(color = Color.White.copy(alpha = 0.85f), fontSize = 14.sp, fontWeight = FontWeight.Bold), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    BasicText(env.media.artist, style = TextStyle(color = Color.White.copy(alpha = 0.45f), fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Transport(env.media.playing, big = 42.dp, small = 34.dp)
            }
            Spacer(Modifier.height(10.dp))
            ProgressLine(env, env.primary, Color.White.copy(alpha = 0.12f), Modifier.fillMaxWidth().height(2.dp))
        }
    }
}

/** Bir satirin takim yildizini ciz. ms: soz zamani; alpha: satir genel saydamligi. */
private fun DrawScope.drawLine(map: StarMap, ms: Long, alpha: Float, accent: Color) {
    val line = map.line
    val ci = line.activeWord(ms)
    if (ci < 0) return
    val shadow = Shadow(accent, Offset.Zero, 26f * density / 2.6f)
    for (i in 0..ci.coerceAtMost(map.pos.lastIndex)) {
        val w = line.words[i]
        val p = map.pos[i]
        val born = ((ms - w.t) / 320f).coerceIn(0f, 1f)
        val grow = 1f - (1f - born) * (1f - born) * (1f - born)
        val active = i == ci
        // aktif: tam boy, parlak; eskiler: kucuk ve soluk iz (yasa gore daha da soner)
        val age = (ci - i).toFloat()
        val target = if (active) 1f else (0.42f - age * 0.02f).coerceAtLeast(0.30f)
        val sc = if (active) 0.55f + 0.45f * grow else target
        val a = alpha * if (active) (0.35f + 0.65f * grow) else (0.42f - age * 0.04f).coerceAtLeast(0.14f)
        // baglanti cizgisi: onceki yildizdan buyuyerek uzanir
        if (i > 0) {
            val q = map.pos[i - 1]
            val end = if (active) q + (p - q) * grow else p
            drawLine(accent.copy(alpha = alpha * if (active) 0.85f else 0.22f), q, end, strokeWidth = (if (active) 1.6f else 1f) * density)
        }
        drawCircle(if (active) Color.White else accent, (if (active) 3.2f else 2f) * density, p - Offset(0f, map.words[i].size.height * sc * 0.62f), alpha = a)
        val lay = map.words[i]
        withTransform({ scale(sc, sc, p) }) {
            drawText(lay, color = Color.White, topLeft = Offset(p.x - lay.size.width / 2f, p.y - lay.size.height / 2f), alpha = a,
                shadow = if (active) shadow else null)
        }
    }
}

/** Sabit tohumlu arka plan yildizlari; orta frekansla hafifce titresir. */
private class Starfield(n: Int) {
    private val xs = FloatArray(n); private val ys = FloatArray(n); private val rs = FloatArray(n); private val ph = FloatArray(n)
    init { val r = java.util.Random(7); for (i in 0 until n) { xs[i] = r.nextFloat(); ys[i] = r.nextFloat(); rs[i] = 0.4f + r.nextFloat() * 1.1f; ph[i] = r.nextFloat() * 6.28f } }
    fun draw(d: DrawScope, now: Long, mid: Float, tint: Color) = with(d) {
        val t = now / 1000f
        for (i in xs.indices) {
            val tw = 0.25f + 0.35f * (0.5f + 0.5f * sin(t * 1.3f + ph[i])) + mid * 0.4f
            drawCircle(if (i % 9 == 0) tint else Color.White, rs[i] * density, Offset(xs[i] * size.width, ys[i] * size.height), alpha = tw.coerceAtMost(0.9f))
        }
    }
}
