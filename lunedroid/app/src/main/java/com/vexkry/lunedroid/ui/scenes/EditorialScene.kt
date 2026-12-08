package com.vexkry.lunedroid.ui.scenes

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.vexkry.lunedroid.data.SweepStyle
import com.vexkry.lunedroid.karaoke.KLine
import com.vexkry.lunedroid.karaoke.KWord
import com.vexkry.lunedroid.ui.*
import com.vexkry.lunedroid.ui.shaders.FluidBackground
import kotlinx.coroutines.delay

/** Ince italik serif ile yazilan baglac/edat/zamir kelimeleri (EN + TR). Karsilastirma Locale.ROOT kucuk harfle. */
private val CONNECTORS = setOf(
    "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "for", "with", "from", "by", "as", "is", "am", "are",
    "was", "be", "i", "i'm", "me", "my", "you", "your", "it", "it's", "we", "so", "if", "that", "this", "just", "like", "all",
    "oh", "no", "yeah", "up", "out", "into", "than", "then", "when", "da", "de", "ve", "ile", "ki", "bir", "bu", "şu", "o",
    "ben", "sen", "biz", "siz", "mi", "mı", "mu", "mü", "ya", "ama", "için", "gibi", "çok", "en", "ne", "her", "hiç",
)
private fun bare(w: String) = w.lowercase(java.util.Locale.ROOT).trim { !it.isLetterOrDigit() && it != '\'' }
private fun isConnector(w: String) = bare(w) in CONNECTORS || bare(w).replace('ı', 'i') in CONNECTORS

/** Satir kelimelerini 3-5 kelimelik obeklere bol (noktalamada kir, tek kelimelik yetim birakma). */
internal fun chunksOf(n: Int, words: List<String>): List<IntRange> {
    if (n <= 5) return listOf(0 until n)
    val out = ArrayList<IntRange>(); var s = 0
    for (i in 0 until n) {
        val len = i - s + 1
        val punct = words[i].lastOrNull()?.let { it in ",.;:!?…—" } == true
        if ((len >= 3 && punct) || (len == 4 && n - (i + 1) != 1) || len == 5) { out += s..i; s = i + 1 }
    }
    if (s < n) {
        val last = out.lastOrNull()
        if (n - s <= 2 && last != null && last.last - last.first + 1 <= 3) out[out.size - 1] = last.first until n else out += s until n
    }
    return out
}

/** Obegi kendi KLine'ina (yerel indeksler) + karma tipografiye cevir. Harf sayisi korunur. */
private fun chunkLine(line: KLine, r: IntRange, songTr: Boolean): Pair<KLine, AnnotatedString> {
    val a = line.words[r.first].start; val b = line.words[r.last].end.coerceAtMost(line.text.length)
    val sub = line.text.substring(a, b)
    val words = r.map { i -> val w = line.words[i]; w.copy(start = w.start - a, end = (w.end - a).coerceAtMost(sub.length)) }
    val chars = sub.toCharArray()
    val single = words.size == 1
    for (w in words) {
        val seg = String(chars, w.start, w.end - w.start)
        val t = if (!single && isConnector(seg)) Caps.lower(seg, songTr) else Caps.upper(seg, songTr)
        if (t.length == seg.length) t.toCharArray().copyInto(chars, w.start)
    }
    val text = String(chars)
    val serif = SpanStyle(fontFamily = FontFamily.Serif, fontStyle = FontStyle.Italic, fontWeight = FontWeight.Light, fontSize = 0.66.em, letterSpacing = 0.em)
    val ann = AnnotatedString.Builder(text).apply {
        if (!single) for (w in words) if (isConnector(text.substring(w.start, w.end))) addStyle(serif, w.start, w.end)
    }.toAnnotatedString()
    return KLine(line.key + "#" + r.first, text, words, line.gap) to ann
}

/** Tek satira sigan en buyuk yazi boyutu (sarma yok). */
private fun fitOneLine(m: TextMeasurer, text: AnnotatedString, style: TextStyle, maxW: Int, maxH: Int, minSp: Float, maxSp: Float): TextLayoutResult {
    fun measure(sp: Float) = m.measure(text, style.copy(fontSize = sp.sp), softWrap = false, maxLines = 1, constraints = Constraints(maxWidth = Constraints.Infinity))
    var lo = minSp; var hi = maxSp; var best = measure(lo)
    repeat(9) {
        val mid = (lo + hi) / 2f
        val r = measure(mid)
        if (r.size.width <= maxW && r.size.height <= maxH) { best = r; lo = mid } else hi = mid
    }
    return best
}

/**
 * Sahne 1 - Editorial Ripple v2 (Whole-Word Focus)
 * - SIFIR blur / golge: soylenmemis kelimeler yalnizca dusuk opaklikta (0.16) bekler; gecmis 0.35; aktif tam beyaz.
 * - Progresif tek satir: satir 3-5 kelimelik obeklere bolunur, ekranda her an tek obek. Guclu tek kelime = "hero".
 * - Ust bilgi / onceki-sonraki satir yok; medya kontrolleri gizli, dokununca 3 sn gorunur.
 * - Sag altta buyuk yuvarlak kapak + aura + bas/kick ile genisleyen 3-4 belirgin halka. Arka plan AGSL (API 33+).
 */
@Composable
fun EditorialScene(env: LuneEnv) {
    val idx by rememberLineIndex(env)
    val line = remember(idx, env.lyricsState, env.style, env.media.trackKey) { env.kline(idx) }
    val texts = remember(line) { line.words.map { line.text.substring(it.start, it.end.coerceAtMost(line.text.length)) } }
    val chunks = remember(line) { if (line.words.isEmpty()) emptyList() else chunksOf(line.words.size, texts) }
    val chunkIdx by remember(line, chunks) {
        derivedStateOf {
            val ci = line.activeWord(env.lyricMs())
            var c = 0
            for (j in chunks.indices) if (ci >= chunks[j].first) c = j
            c
        }
    }
    val pair = remember(line, chunkIdx, env.turkishSong) {
        if (chunks.isEmpty()) line to AnnotatedString(line.text) else chunkLine(line, chunks[chunkIdx.coerceIn(0, chunks.lastIndex)], env.turkishSong)
    }
    val hero = pair.first.words.size == 1 && chunks.size == 1 && !line.gap
    val art = rememberArt(env.media.art)
    val touchAt by env.touch
    var showCtl by remember { mutableStateOf(false) }
    LaunchedEffect(touchAt) { if (touchAt > 0) { showCtl = true; delay(3000); showCtl = false } }

    Box(Modifier.fillMaxSize().background(Color(0xFF050507))) {
        FluidBackground(env, Modifier.fillMaxSize(), dim = 0.22f)
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.35f), Color.Black.copy(alpha = 0.7f)))))
        BoxWithConstraints(Modifier.fillMaxSize().systemBarsPadding().padding(horizontal = 26.dp)) {
            val maxW = constraints.maxWidth; val maxH = constraints.maxHeight
            ChunkText(env, pair.first, pair.second, hero, maxW, maxH,
                Modifier.align(Alignment.CenterStart).padding(bottom = (maxHeight * 0.12f)))
        }
        RippleCover(env, art, Modifier.align(Alignment.BottomEnd).systemBarsPadding().padding(end = 6.dp, bottom = 6.dp).size(230.dp))
        AnimatedVisibility(showCtl, Modifier.align(Alignment.BottomStart), enter = fadeIn(), exit = fadeOut()) {
            Column(Modifier.systemBarsPadding().padding(start = 26.dp, bottom = 24.dp).widthIn(max = 280.dp)) {
                BasicText(env.media.title, style = TextStyle(color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold), maxLines = 1, overflow = TextOverflow.Ellipsis)
                BasicText(env.media.artist, style = TextStyle(color = Color.White.copy(alpha = 0.55f), fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(12.dp))
                Transport(env.media.playing, big = 46.dp, small = 36.dp)
                Spacer(Modifier.height(12.dp))
                ProgressLine(env, env.primary, Color.White.copy(alpha = 0.15f), Modifier.fillMaxWidth().height(2.dp))
            }
        }
    }
}

@Composable
private fun ChunkText(env: LuneEnv, line: KLine, ann: AnnotatedString, hero: Boolean, maxW: Int, maxH: Int, modifier: Modifier) {
    val measurer = rememberTextMeasurer(cacheSize = 8)
    val scale = env.settings.textScale
    val style = TextStyle(color = Color.White, fontWeight = FontWeight.Black, letterSpacing = (-0.025).em)
    val layout = remember(line.key, ann, maxW, maxH, hero, scale) {
        if (hero) fitOneLine(measurer, ann, style, maxW, (maxH * 0.42f).toInt(), 48f * scale, 200f * scale)
        else fitOneLine(measurer, ann, style, maxW, (maxH * 0.26f).toInt(), 26f * scale, 120f * scale)
    }
    val paths = remember(layout, line) { WordPaths(layout, line) }
    // sifir blur giris: yalnizca opaklik + kucuk kayma
    val enter = remember { Animatable(0f) }
    LaunchedEffect(line.key) { enter.snapTo(0f); enter.animateTo(1f, tween(420)) }
    val d = androidx.compose.ui.platform.LocalDensity.current
    val sz = with(d) { DpSize(layout.size.width.toDp(), layout.size.height.toDp()) }
    Canvas(modifier.requiredSize(sz).graphicsLayer { alpha = enter.value; translationY = (1f - enter.value) * 18.dp.toPx() }) {
        drawKaraoke(layout, line, env.lyricMs(), SweepStyle.FOCUS, on = Color.White, off = Color.White.copy(alpha = 0.16f),
            glow = env.primary, glowAmount = 0f, paths = paths, sungAlpha = 0.35f, strict = env.settings.strictReveal)
    }
}

/** Basla/kick ile tetiklenen 3-4 belirgin esmerkezli halka + aura + nabiz atan buyuk yuvarlak kapak. Ayirma yok. */
@Composable
private fun RippleCover(env: LuneEnv, art: ImageBitmap?, modifier: Modifier) {
    val st = remember { RippleState() }
    val clip = remember { Path() }
    Canvas(modifier) {
        val now = env.frame.value / 1_000_000L
        val sub = env.audio.sub
        st.update(now, sub, env.media.playing)
        val r0 = size.minDimension * 0.27f
        val c = Offset(size.width - r0 * 1.25f, size.height - r0 * 1.25f)
        // aura
        val auraR = r0 * (2.3f + 0.5f * sub)
        drawCircle(Brush.radialGradient(listOf(env.primary.copy(alpha = 0.50f + 0.3f * sub), env.primary.copy(alpha = 0.12f), Color.Transparent), c, auraR), auraR, c)
        val stroke = 2.6.dp.toPx()
        for (i in st.births.indices) {
            val b = st.births[i]; if (b == 0L) continue
            val t = (now - b) / 1500f
            if (t >= 1f) { st.births[i] = 0L; continue }
            val e = 1f - (1f - t) * (1f - t)
            val col = if (i % 2 == 0) env.primary else Color.White
            drawCircle(col.copy(alpha = 0.85f * (1f - t) * st.power[i]), r0 * (1.05f + 1.75f * e), c, style = Stroke(stroke * (1.5f - t)))
        }
        val r = r0 * (1f + 0.05f * sub)
        drawCircle(Color.White.copy(alpha = 0.10f + 0.2f * sub), r + 4.dp.toPx(), c, style = Stroke(1.5.dp.toPx()))
        if (art != null) {
            clip.reset(); clip.addOval(androidx.compose.ui.geometry.Rect(c, r))
            clipPath(clip) {
                drawImage(art, srcSize = IntSize(art.width, art.height),
                    dstOffset = IntOffset((c.x - r).toInt(), (c.y - r).toInt()), dstSize = IntSize((2 * r).toInt(), (2 * r).toInt()))
            }
        } else drawCircle(env.primary, r, c)
    }
}

private class RippleState {
    val births = LongArray(4); val power = FloatArray(4)          // en fazla 4 halka
    private var prev = 0f; private var last = 0L; private var slot = 0
    fun update(now: Long, sub: Float, playing: Boolean) {
        val rising = sub - prev; prev = sub
        val gap = now - last
        val hit = (sub > 0.45f && rising > 0.06f && gap > 220) ||        // bas / kick vurusu
            (playing && sub < 0.02f && gap > 1000)                       // ses verisi yok: sakin nabiz
        if (hit) { births[slot] = now; power[slot] = if (sub > 0.02f) (0.6f + sub).coerceAtMost(1f) else 0.55f; slot = (slot + 1) % births.size; last = now }
    }
}

