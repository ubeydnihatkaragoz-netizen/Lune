package com.vexkry.lunedroid

import com.vexkry.lunedroid.audio.Fft
import com.vexkry.lunedroid.data.SweepStyle
import com.vexkry.lunedroid.karaoke.KaraokeTiming
import com.vexkry.lunedroid.lyrics.LyricLine
import com.vexkry.lunedroid.lyrics.Lrc
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class CoreLogicTest {
    @Test fun parsesStandardAndEnhancedLrc() {
        val l = Lrc.parse("[ar:x]\n[00:12.34]<00:12.34>Hel<00:12.80>lo <00:13.00>world\n[01:02.5][01:30.123]Hi there\n[00:01]plain")
        assertEquals(listOf(1000L, 12340L, 62500L, 90123L), l.map { it.t })
        assertEquals("Hello world", l[1].text)
        assertEquals(listOf(12340L, 12800L, 13000L), l[1].words!!.map { it.t })
    }

    @Test fun sanitizesTitles() {
        assertEquals("Title", Lrc.sanitizeTitle("Title - 2009 Remastered Version"))
        assertEquals("Song", Lrc.sanitizeTitle("Song (Official Video)"))
        assertEquals("Blinding Lights", Lrc.sanitizeTitle("Blinding Lights (feat. X) [Slowed + Reverb]"))
        assertEquals("A - B", Lrc.sanitizeTitle("A - B - Remastered"))
        assertEquals("Daft Punk", Lrc.sanitizeArtist("Daft Punk - Topic"))
        assertEquals("Artist A", Lrc.sanitizeArtist("Artist A, Artist B"))
    }

    @Test fun karaokeTimingIsContinuousAndCapped() {
        val lines = listOf(LyricLine(0, "Gece boyunca yıldızlar şahit oldu, bize"), LyricLine(20000, "next"))
        val k = KaraokeTiming.build(lines, 0, SweepStyle.SWEEP)
        assertEquals("Gece boyunca yıldızlar şahit oldu, bize", k.text)
        assertEquals(6, k.words.size)
        assertTrue(k.words.zipWithNext().all { (a, b) -> a.t < b.t && a.e <= b.t })
        assertTrue(k.words.last().e <= KaraokeTiming.MAX_LINE_MS)           // 20 sn bosluk 6.5 sn'ye tavanli
        assertEquals("boyunca", k.text.substring(k.words[1].start, k.words[1].end))
        // uzun kelime daha uzun surer
        assertTrue(k.words[2].e - k.words[2].t > k.words[5].e - k.words[5].t)
        assertEquals(-1, k.activeWord(-5)); assertEquals(0, k.activeWord(1))
        val fade = KaraokeTiming.build(lines, 0, SweepStyle.FADE)
        assertTrue(fade.words.all { it.t == 0L })
        val gap = KaraokeTiming.build(listOf(LyricLine(0, ""), LyricLine(3000, "x")), 0, SweepStyle.SWEEP)
        assertTrue(gap.gap)
    }

    @Test fun enhancedTimingUsesRealWordStarts() {
        val ln = Lrc.parse("[00:10.00]<00:10.00>Hold <00:10.50>on <00:11.20>tight\n[00:14.00]x")
        val k = KaraokeTiming.build(ln, 0, SweepStyle.SWEEP)
        assertEquals("Hold on tight", k.text)
        assertEquals(listOf(10000L, 10500L, 11200L), k.words.map { it.t })
        assertEquals(10500L, k.words[0].e)
        val syl = KaraokeTiming.build(Lrc.parse("[00:01.00]<00:01.00>Hel<00:01.40>lo <00:02.00>world\n[00:04.00]x"), 0, SweepStyle.SWEEP)
        assertEquals("Hello world", syl.text)
        assertEquals(2, syl.words.size)
        assertEquals(listOf(1000L, 2000L), syl.words.map { it.t })
    }

    @Test fun fftFindsTonePeak() {
        val n = 2048; val sr = 44100f
        val buf = FloatArray(n) { (0.5 * sin(2 * PI * 1000.0 * it / sr)).toFloat() }
        val f = Fft(n); f.run(buf, 0)
        val peak = f.mag.indices.maxByOrNull { f.mag[it] }!!
        assertEquals(1000.0, peak * sr / n.toDouble(), sr / n * 1.5)
    }

    // ---------------- v4 ----------------
    @Test fun parsesTtmlRichsync() {
        val doc = """<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="x" itunes:timing="Word"><body><div>
            <p begin="1.0" end="3.0"><span begin="1.0" end="1.4">Hel</span><span begin="1.4" end="1.8">lo</span> <span begin="2.0" end="2.6">world</span><span ttm:role="x-bg" begin="2.6" end="2.9">(bg)</span></p>
            <p begin="00:04.000" end="00:05.500"><span begin="00:04.000" end="00:05.000">Again &amp; again</span></p></div></body></tt>"""
        val u = com.vexkry.lunedroid.lyrics.Ttml.parse(doc, "t")!!
        assertEquals(com.vexkry.lunedroid.lyrics.SyncType.RICHSYNC, u.syncType)
        assertEquals("Hello world", u.lines[0].text)
        assertEquals(listOf(1000L to 1800L, 2000L to 2600L), u.lines[0].words.map { it.startMs to it.endMs })
        assertEquals(2, u.lines[0].words[0].syllables.size)
        assertEquals("Again & again", u.lines[1].text)
        val lyr = u.toLyrics()
        assertEquals(2600L, lyr.lines[0].words!![1].e)
    }

    @Test fun karaokeUsesSourceWordEnds() {
        val lines = listOf(LyricLine(1000, "Hello world", listOf(com.vexkry.lunedroid.lyrics.LyricWord(1000, "Hello ", 1500), com.vexkry.lunedroid.lyrics.LyricWord(2000, "world ", 2600))))
        val k = KaraokeTiming.build(lines, 0, SweepStyle.FOCUS)
        assertEquals(1500L, k.words[0].e)
        assertEquals(2600L, k.words[1].e)
    }

    @Test fun playbackClockTiers() {
        val pc = com.vexkry.lunedroid.media.PlaybackClock
        assertEquals(com.vexkry.lunedroid.media.PlaybackClock.Action.NONE, pc.correct(10_000, 10_010).action)
        assertEquals(10_004L, pc.correct(10_000, 10_030).positionMs)          // 0.15 lerp
        assertEquals(10_050L, pc.correct(10_000, 10_100).positionMs)          // 0.5 lerp
        assertEquals(12_000L, pc.correct(10_000, 12_000).positionMs)          // seek
    }

    @Test fun localeSafeCaps() {
        val c = com.vexkry.lunedroid.ui.Caps
        assertEquals("ANIMAL", c.upper("animal"))
        assertEquals("I'M SAYING", c.upper("I'm saying", songTr = true))   // Turkce sarkida bile Ingilizce satir: I, İ degil
        assertEquals("what i feel", c.lower("WHAT I FEEL"))
        assertEquals("GECE YILDIZLAR", c.upper("gece yıldızlar"))
        assertEquals("SENİ SEVİYORUM", c.upper("seni seviyorum", songTr = true))
    }

    @Test fun chunksAreThreeToFiveWords() {
        val w = "I never thought I'd find a love like this".split(" ")
        val ch = com.vexkry.lunedroid.ui.scenes.chunksOf(w.size, w)
        assertTrue(ch.all { it.count() in 2..5 })
        assertEquals(w.size, ch.sumOf { it.count() })
        assertEquals(listOf(0 until 3), com.vexkry.lunedroid.ui.scenes.chunksOf(3, listOf("a", "b", "c")))
    }
}
