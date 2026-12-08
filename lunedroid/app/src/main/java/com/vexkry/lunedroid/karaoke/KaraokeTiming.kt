package com.vexkry.lunedroid.karaoke

import com.vexkry.lunedroid.data.SweepStyle
import com.vexkry.lunedroid.lyrics.LyricLine

/** Satirdaki bir kelime: metindeki karakter araligi + mutlak baslangic/bitis (ms). */
data class KWord(val start: Int, val end: Int, val t: Long, val e: Long)

/** Karaoke icin hazir satir: tam metin en bastan bilinir; kelimeler yalnizca zamanlamadir. */
data class KLine(val key: String, val text: String, val words: List<KWord>, val gap: Boolean = false) {
    /** ms aninda satir uzerindeki aktif kelime ve ilerlemesi (-1: henuz baslamadi). Ayirma yapmaz. */
    fun activeWord(ms: Long): Int {
        var ci = -1
        for (i in words.indices) if (words[i].t <= ms) ci = i else break
        return ci
    }
    fun progress(i: Int, ms: Long): Float {
        val w = words[i]
        return ((ms - w.t).toFloat() / maxOf(60L, w.e - w.t)).coerceIn(0f, 1f)
    }
}

/**
 * Karaoke Sweep zamanlama motoru (LuneWin karaoke_engine.js ile ayni kurallar):
 * - Enhanced LRC: gercek kelime baslangiclari; bitis = sonraki kelimenin baslangici.
 * - Standart LRC: satir suresi (bir sonraki satira kadar, en fazla 6500 ms) kelimelerin
 *   karakter + hece agirligina gore bolunur; noktalama sonrasi kisa nefes payi.
 * - Line Fade: tum kelimeler satir basinda birlikte yanar.
 */
object KaraokeTiming {
    const val MAX_LINE_MS = 6500L
    private val VOWELS = Regex("[aeıioöuüâîûyAEIİOÖUÜÂÎÛY]")
    private val TOKEN = Regex("""\S+""")

    private fun weight(w: String): Float {
        val core = w.filter { it.isLetterOrDigit() || it == '\'' }
        val syl = maxOf(1, VOWELS.findAll(core).count())
        return core.length * 0.55f + syl * 1.6f + 0.8f
    }
    private fun pauseAfter(w: String): Float = when {
        Regex("""[.!?…]["')\]]?$""").containsMatchIn(w) -> 2.2f
        Regex("""[,;:—–-]["')\]]?$""").containsMatchIn(w) -> 1.2f
        else -> 0f
    }

    fun build(lines: List<LyricLine>, idx: Int, style: SweepStyle): KLine {
        val ln = lines[idx]
        val next = lines.getOrNull(idx + 1)
        val lineEnd = next?.t ?: (ln.t + 4200)
        val span = (lineEnd - ln.t).coerceIn(300, MAX_LINE_MS)
        val key = "$idx:${ln.t}:${style.name}"
        if (ln.text.isBlank() && ln.words.isNullOrEmpty()) {
            return KLine(key, "•  •  •", listOf(KWord(0, 7, ln.t, ln.t + minOf(span, 1600))), gap = true)
        }
        val text: String
        var words: List<KWord>
        val ws = ln.words
        if (!ws.isNullOrEmpty()) {
            // Parcalar hece duzeyinde olabilir (<..>Hel<..>lo): bosluk yoksa onceki kelimeye eklenir
            val sb = StringBuilder(); val out = ArrayList<KWord>(); val ends = ArrayList<Long>()
            var spaceBefore = true
            for (w in ws) {
                var first = true
                for (m in TOKEN.findAll(w.text)) {
                    val joined = first && m.range.first == 0 && !spaceBefore && out.isNotEmpty()
                    if (joined) {
                        sb.append(m.value); out[out.size - 1] = out.last().copy(end = sb.length)
                        ends[ends.size - 1] = maxOf(ends.last(), w.e)
                    } else {
                        if (sb.isNotEmpty()) sb.append(' ')
                        val s = sb.length; sb.append(m.value)
                        out += KWord(s, sb.length, w.t, 0); ends += w.e
                    }
                    first = false
                }
                spaceBefore = w.text.isEmpty() || w.text.last().isWhitespace()
            }
            text = sb.toString()
            words = out.mapIndexed { i, w ->
                val src = ends[i]
                val nx = out.getOrNull(i + 1)?.t
                // richsync/wordsync: kaynagin gercek kelime bitisi; yoksa sonraki kelimenin baslangici
                var e = if (src > w.t) (if (nx != null) minOf(src, maxOf(nx, w.t + 120)) else src)
                    else nx ?: minOf(lineEnd, w.t + maxOf(450L, (w.t - out[0].t) / maxOf(1, i) * 5 / 4))
                if (e <= w.t) e = w.t + 220
                w.copy(e = e)
            }
        } else {
            text = ln.text.trim().replace(Regex("""\s+"""), " ")
            val toks = TOKEN.findAll(text).toList()
            val wts = toks.map { weight(it.value) }
            val pss = toks.mapIndexed { i, m -> if (i < toks.size - 1) pauseAfter(m.value) else 0f }
            val total = wts.sum() + pss.sum()
            val sing = span * 0.9f
            var acc = 0f
            words = toks.mapIndexed { i, m ->
                val s = ln.t + (sing * acc / total).toLong(); acc += wts[i]
                val e = ln.t + (sing * acc / total).toLong(); acc += pss[i]
                KWord(m.range.first, m.range.last + 1, s, maxOf(e, s + 120))
            }
        }
        if (style == SweepStyle.FADE && words.isNotEmpty()) {
            val t0 = words[0].t
            words = words.map { it.copy(t = t0, e = t0 + 380) }
        }
        return KLine(key, text, words)
    }

    /** Durum metni (soz yok / yukleniyor): tamamen parlak, zamansiz. */
    fun still(text: String): KLine = KLine("s:$text", text, listOf(KWord(0, text.length, Long.MIN_VALUE / 4, Long.MIN_VALUE / 4 + 1)))
}
