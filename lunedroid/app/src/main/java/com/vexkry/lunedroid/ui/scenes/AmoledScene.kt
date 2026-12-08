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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.vexkry.lunedroid.ui.*

private val ORANGE = Color(0xFFE4572E)

/** Sahne 4 - Pure AMOLED: saf #000000, gradyansiz/parlamasiz monokrom tipografi, dot-matrix saat, tek turuncu vurgu. */
@Composable
fun AmoledScene(env: LuneEnv) {
    val idx by rememberLineIndex(env)
    val line = remember(idx, env.lyricsState, env.style, env.media.trackKey) { env.kline(idx) }
    val next = remember(idx, env.lyricsState) { env.nextText(idx) }
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val maxW = maxWidth; val maxH = maxHeight
        Column(Modifier.fillMaxSize().systemBarsPadding().padding(horizontal = 26.dp, vertical = 22.dp)) {
            if (env.settings.dotClock) {
                Canvas(Modifier.fillMaxWidth(0.82f).height(if (maxW > maxH) 54.dp else 64.dp)) { env.frame.value; drawDotClock(clockText(withSeconds = true)) }
            } else {
                TickingText({ clockText() }, TextStyle(color = Color.White, fontSize = 56.sp, fontWeight = FontWeight.Thin))
            }
            Spacer(Modifier.weight(1f))
            Row(verticalAlignment = Alignment.Top) {
                Box(Modifier.padding(top = 14.dp).size(9.dp).background(ORANGE))
                Spacer(Modifier.width(14.dp))
                KaraokeText(env, line, TextStyle(color = Color.White, fontWeight = FontWeight.Bold, lineHeight = 1.1.em),
                    Modifier.weight(1f).heightIn(max = maxH * 0.42f), on = Color.White, off = Color(0xFF3A3A3A), glowAmount = 0f, minSp = 22f, maxSp = 58f)
            }
            Spacer(Modifier.height(16.dp))
            BasicText(next, Modifier.padding(start = 23.dp), style = TextStyle(color = Color(0xFF5A5A5A), fontSize = 18.sp, fontWeight = FontWeight.SemiBold), maxLines = 2, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.weight(1f))
            BasicText(env.media.title, style = TextStyle(color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText(env.media.artist, style = TextStyle(color = Color(0xFF8C8C8C), fontSize = 15.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(14.dp))
            ProgressLine(env, ORANGE, Color(0xFF262626), Modifier.fillMaxWidth().height(2.dp))
        }
    }
}
