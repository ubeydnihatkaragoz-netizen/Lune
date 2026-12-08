package com.vexkry.lunedroid.ui.scenes

import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.BasicText
import com.vexkry.lunedroid.audio.AudioEngine
import com.vexkry.lunedroid.ui.*
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** Sahne 3 - Circular Halo Spectrum: donen yuvarlak kapak + 360° radyal FFT cubuklari + BUYUK HARF karaoke sweep. */
@Composable
fun SpectrumScene(env: LuneEnv) {
    val art = rememberArt(env.media.art)
    val idx by rememberLineIndex(env)
    val line = remember(idx, env.lyricsState, env.style, env.media.trackKey) { env.kline(idx).let { val u = Caps.upper(it.text, env.turkishSong); if (u.length == it.text.length) it.copy(text = u) else it } }
    val next = remember(idx, env.lyricsState) { Caps.upper(env.nextText(idx), env.turkishSong) }
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val maxW = maxWidth; val maxH = maxHeight
        // v4: Android 13+ AGSL akiskan zemin (album paleti); daha eskide kapak blur yedegi
        if (Build.VERSION.SDK_INT >= 33) com.vexkry.lunedroid.ui.shaders.FluidBackground(env, Modifier.fillMaxSize(), dim = 0.75f)
        else if (art != null) Image(art, null, Modifier.fillMaxSize().alpha(0.45f).then(if (Build.VERSION.SDK_INT >= 31) Modifier.blur(60.dp) else Modifier), contentScale = ContentScale.Crop)
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f)))
        val landscape = maxW > maxH
        val ringSize = if (landscape) min(maxHeight.value * 0.78f, maxWidth.value * 0.42f).dp else min(maxWidth.value * 0.86f, maxHeight.value * 0.44f).dp
        val lyricStyle = TextStyle(color = Color.White, fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp, lineHeight = 1.02.em)
        if (landscape) {
            Row(Modifier.fillMaxSize().padding(horizontal = 36.dp, vertical = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    KaraokeText(env, line, lyricStyle, Modifier.fillMaxWidth().heightIn(max = maxH * 0.5f), glow = env.primary, minSp = 22f, maxSp = 64f)
                    Spacer(Modifier.height(14.dp))
                    BasicText(next, style = TextStyle(color = Color.White.copy(alpha = 0.34f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                SpectrumRing(env, art, Modifier.size(ringSize))
            }
        } else {
            Column(Modifier.fillMaxSize().padding(horizontal = 24.dp).systemBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
                ClockHeader(Modifier.fillMaxWidth().padding(top = 8.dp))
                Spacer(Modifier.weight(0.4f))
                SpectrumRing(env, art, Modifier.size(ringSize))
                Spacer(Modifier.weight(0.3f))
                KaraokeText(env, line, lyricStyle, Modifier.fillMaxWidth().heightIn(max = maxH * 0.22f), glow = env.primary, minSp = 20f, maxSp = 46f)
                Spacer(Modifier.height(10.dp))
                BasicText(next, Modifier.fillMaxWidth(), style = TextStyle(color = Color.White.copy(alpha = 0.34f), fontSize = 13.sp, fontWeight = FontWeight.SemiBold), maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.weight(0.4f))
                MiniPlayer(env, art, Modifier.fillMaxWidth().padding(bottom = 18.dp))
            }
        }
    }
}

@Composable
private fun SpectrumRing(env: LuneEnv, art: androidx.compose.ui.graphics.ImageBitmap?, modifier: Modifier) {
    val audio = env.audio
    val sens = env.settings.spectrumSensitivity
    val primary = env.primary; val secondary = env.secondary
    val path = remember { Path() }
    Canvas(modifier) {
        val t = env.frame.value / 1e9
        val c = Offset(size.width / 2, size.height / 2)
        val discR = size.minDimension * 0.30f
        val maxLen = size.minDimension * 0.18f
        val r0 = discR + 8.dp.toPx()
        val bands = audio.bands
        val n = 84; val half = n / 2
        val stroke = (2 * PI * r0 / n * 0.46).toFloat().coerceAtLeast(2.dp.toPx())
        for (pass in 0..1) {                                   // 0: yumusak parlama, 1: net cubuk
            for (i in 0 until n) {
                val k = if (i <= half) i.toFloat() / half else (n - i).toFloat() / half
                val f = k.toDouble().pow(0.82).toFloat() * (AudioEngine.BANDS - 1)
                val i0 = f.toInt(); val i1 = (i0 + 1).coerceAtMost(AudioEngine.BANDS - 1)
                val v = ((bands[i0] + (bands[i1] - bands[i0]) * (f - i0)) * sens).coerceAtMost(1.15f)
                val len = 3.dp.toPx() + v * maxLen
                val a = -PI / 2 + i * 2 * PI / n
                val ca = cos(a).toFloat(); val sa = sin(a).toFloat()
                val col = lerp(primary, secondary, (v * 0.9f).coerceIn(0f, 1f))
                drawLine(
                    if (pass == 0) col.copy(alpha = 0.22f * env.settings.glow + 0.05f) else col,
                    Offset(c.x + ca * r0, c.y + sa * r0), Offset(c.x + ca * (r0 + len), c.y + sa * (r0 + len)),
                    strokeWidth = if (pass == 0) stroke * 2.6f else stroke, cap = StrokeCap.Round,
                )
            }
        }
        // ince parlak halka (bas ile nefes alir)
        drawCircle(Color.White.copy(alpha = 0.3f + audio.sub * 0.45f), discR + 3.dp.toPx() + audio.sub * 3.dp.toPx(), c, style = Stroke(1.5.dp.toPx()))
        // donen yuvarlak kapak
        path.reset(); path.addOval(androidx.compose.ui.geometry.Rect(c, discR))
        clipPath(path) {
            if (art != null) {
                val ang = if (env.media.playing) ((t * 12.0) % 360.0).toFloat() else 0f
                rotate(ang, c) {
                    val d = (discR * 2).toInt()
                    drawImage(art, srcOffset = IntOffset.Zero, srcSize = IntSize(art.width, art.height),
                        dstOffset = IntOffset((c.x - discR).toInt(), (c.y - discR).toInt()), dstSize = IntSize(d, d))
                }
            } else drawCircle(lerp(primary, Color.Black, 0.4f), discR, c)
        }
        drawCircle(Color.Black.copy(alpha = 0.25f), discR, c, style = Stroke(discR * 0.08f))
    }
}

@Composable
fun ClockHeader(modifier: Modifier = Modifier) {
    Column(modifier, horizontalAlignment = Alignment.End) {
        TickingText({ clockText() }, TextStyle(color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.ExtraLight))
        TickingText({ dateText() }, TextStyle(color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp))
    }
}

@Composable
fun MiniPlayer(env: LuneEnv, art: androidx.compose.ui.graphics.ImageBitmap?, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        AlbumArt(art, 46.dp, round = true)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            BasicText(env.media.title, style = TextStyle(color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText(env.media.artist, style = TextStyle(color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Transport(env.media.playing, big = 48.dp, small = 38.dp)
    }
}

