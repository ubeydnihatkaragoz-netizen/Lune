package com.vexkry.lunedroid.ui

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import com.vexkry.lunedroid.audio.AudioEngine
import com.vexkry.lunedroid.data.LuneSettings
import com.vexkry.lunedroid.data.SweepStyle
import com.vexkry.lunedroid.karaoke.KLine
import com.vexkry.lunedroid.karaoke.KaraokeTiming
import com.vexkry.lunedroid.lyrics.LyricLine
import com.vexkry.lunedroid.lyrics.LyricsKind
import com.vexkry.lunedroid.lyrics.LyricsState
import com.vexkry.lunedroid.media.MediaState

/**
 * Sahnelere verilen ortam. [frame] her karede degisen tek state'tir ve yalnizca CIZIM asamasinda okunmalidir:
 * boylece 120/144 Hz'de recomposition olmaz, sadece Canvas yeniden cizilir.
 */
@Stable
class LuneEnv(
    val frame: State<Long>,
    val media: MediaState,
    val lyricsState: LyricsState,
    val settings: LuneSettings,
    val audio: AudioEngine,
    /** Son dokunma ani (uptimeMillis): sahne kontrolleri dokununca 3 sn gorunur. */
    val touch: State<Long> = androidx.compose.runtime.mutableLongStateOf(0L),
) {
    val timeline: List<LyricLine> = lyricsState.timeline(media.durationMs)
    val synced: Boolean = lyricsState.lyrics.synced
    /** Sarkinin dili: buyuk/kucuk harf donusumleri bunu kullanir (Caps). */
    val turkishSong: Boolean = Caps.isTurkishSong(sequenceOf(media.title, media.artist) + timeline.asSequence().take(80).map { it.text })
    val primary = Color(media.palette.primary)
    val secondary = Color(media.palette.secondary)
    val deep = Color(media.palette.deep)

    /** Cizim asamasinda: senkronize soz zamani (ms) = enterpole medya konumu + sarki ofseti + global ofset. */
    fun lyricMs(): Long {
        frame.value // kare bagimliligi
        return media.positionNow(SystemClock.elapsedRealtime()) + lyricsState.songOffsetMs + settings.globalOffsetMs
    }
    fun positionMs(): Long { frame.value; return media.positionNow(SystemClock.elapsedRealtime()) }

    fun indexAt(ms: Long): Int {
        val tl = timeline; var lo = 0; var hi = tl.size - 1; var ans = -1
        while (lo <= hi) { val m = (lo + hi) ushr 1; if (tl[m].t <= ms) { ans = m; lo = m + 1 } else hi = m - 1 }
        return ans
    }

    fun statusText(): String = when {
        lyricsState.loading -> "Sözler aranıyor…"
        lyricsState.lyrics.kind == LyricsKind.INSTRUMENTAL -> "♪ Enstrümantal"
        lyricsState.offline -> "Çevrimdışı · söz alınamadı"
        !synced -> "Söz bulunamadı"
        else -> "♪"
    }

    /** idx satirinin karaoke hali (-1: henuz ilk satir gelmedi). */
    /** Aktif sahnenin vurgu stili (Editorial/Constellation: Whole-Word Focus). */
    val style: SweepStyle = settings.styleFor(settings.scene)

    fun kline(idx: Int): KLine = when {
        !synced -> KaraokeTiming.still(statusText())
        idx < 0 -> KaraokeTiming.still(media.title.ifBlank { "♪" })
        idx >= timeline.size -> KaraokeTiming.still("")
        else -> KaraokeTiming.build(timeline, idx, style)
    }
    fun nextText(idx: Int): String = if (!synced || settings.strictReveal) "" else timeline.getOrNull(idx + 1)?.text.orEmpty()
}

/** Composition'da okunur ama yalnizca satir degistiginde recomposition tetikler. */
@Composable
fun rememberLineIndex(env: LuneEnv): State<Int> = remember(env) { derivedStateOf { env.indexAt(env.lyricMs()) } }
