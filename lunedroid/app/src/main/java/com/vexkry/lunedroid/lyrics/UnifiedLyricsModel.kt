package com.vexkry.lunedroid.lyrics

/**
 * UnifiedLyricsModel (LuneWin core/lyrics_model.py ile ayni sema). Tum zamanlar ms.
 * syncType: richsync (hece) | wordsync (kelime) | linesync (satir) | plain (zamansiz, tahmini).
 */
enum class SyncType { RICHSYNC, WORDSYNC, LINESYNC, PLAIN }

data class USyllable(val startMs: Long, val endMs: Long, val text: String)
data class UWord(val startMs: Long, val endMs: Long, val text: String, val estimated: Boolean = false, val syllables: List<USyllable> = emptyList())
data class ULine(val startMs: Long, val endMs: Long, val text: String, val words: List<UWord> = emptyList(), val estimated: Boolean = false)

data class UnifiedLyrics(
    val source: String,
    val syncType: SyncType,
    val lines: List<ULine>,
    val instrumental: Boolean = false,
) {
    /** Uygulamanin karaoke motorunun kullandigi bicime donustur (kelime bitisleri korunur). */
    fun toLyrics(): Lyrics {
        if (instrumental) return Lyrics(LyricsKind.INSTRUMENTAL, emptyList(), source)
        if (syncType == SyncType.PLAIN) return Lyrics(LyricsKind.PLAIN, lines.map { LyricLine(0, it.text) }, source)
        val wordLevel = syncType == SyncType.RICHSYNC || syncType == SyncType.WORDSYNC
        val out = lines.map { ln ->
            LyricLine(ln.startMs, ln.text, if (wordLevel && ln.words.isNotEmpty()) ln.words.map { LyricWord(it.startMs, it.text + " ", it.endMs) } else null)
        }
        return Lyrics(if (wordLevel) LyricsKind.ENHANCED else LyricsKind.SYNCED, out, source, syncType)
    }
}

/** Saf Kotlin TTML ayristirici (Apple / Better Lyrics). Android XML API'sine bagimli degil: birim testinde calisir. */
object Ttml {
    private val P = Regex("""<p\b([^>]*)>(.*?)</p>""", setOf(RegexOption.DOT_MATCHES_ALL))
    private val SPAN = Regex("""<span\b([^>]*)>(.*?)</span>""", setOf(RegexOption.DOT_MATCHES_ALL))
    private val ATTR = Regex("""([\w:]+)\s*=\s*"([^"]*)"""")
    private val TAG = Regex("""<[^>]+>""")
    private val CLOCK = Regex("""^(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)$""")

    fun time(v: String?): Long? {
        val s = v?.trim().orEmpty()
        if (s.isEmpty()) return null
        return runCatching {
            when {
                s.endsWith("ms") -> s.dropLast(2).toDouble().toLong()
                s.endsWith("s") -> (s.dropLast(1).toDouble() * 1000).toLong()
                else -> {
                    val m = CLOCK.matchEntire(s) ?: return null
                    val (a, b, c) = m.destructured
                    when {
                        a.isNotEmpty() && b.isNotEmpty() -> ((a.toLong() * 3600 + b.toLong() * 60) * 1000 + (c.toDouble() * 1000)).toLong()
                        a.isNotEmpty() -> (a.toLong() * 60_000 + (c.toDouble() * 1000)).toLong()
                        else -> (c.toDouble() * 1000).toLong()
                    }
                }
            }
        }.getOrNull()
    }

    private fun attrs(s: String) = ATTR.findAll(s).associate { it.groupValues[1].substringAfter(':') to it.groupValues[2] }
    private fun unescape(s: String) = s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&#39;", "'")

    fun parse(doc: String, source: String): UnifiedLyrics? {
        if (!doc.contains("<tt")) return null
        val lines = ArrayList<ULine>()
        var syllabic = false; var anyWords = false
        for (pm in P.findAll(doc)) {
            val pa = attrs(pm.groupValues[1])
            val body = pm.groupValues[2]
            val words = ArrayList<UWord>()
            var cursor = 0
            var spaceBefore = true
            for (sm in SPAN.findAll(body)) {
                val sa = attrs(sm.groupValues[1])
                val between = body.substring(cursor, sm.range.first)
                if (between.any { it.isWhitespace() }) spaceBefore = true
                cursor = sm.range.last + 1
                val role = sa["role"].orEmpty()
                if (role == "x-bg" || role == "x-translation" || role == "x-roman") continue
                val raw = unescape(TAG.replace(sm.groupValues[2], ""))
                val core = raw.trim()
                if (raw.firstOrNull()?.isWhitespace() == true) spaceBefore = true
                if (core.isEmpty()) { spaceBefore = true; continue }
                val b = time(sa["begin"]) ?: continue
                val e = (time(sa["end"]) ?: (b + 250)).coerceAtLeast(b + 1)
                if (words.isNotEmpty() && !spaceBefore) {
                    val w = words.removeAt(words.size - 1)
                    val syl = (if (w.syllables.isEmpty()) listOf(USyllable(w.startMs, w.endMs, w.text)) else w.syllables) + USyllable(b, e, core)
                    words += w.copy(text = w.text + core, endMs = maxOf(w.endMs, e), syllables = syl)
                    syllabic = true
                } else words += UWord(b, e, core)
                spaceBefore = raw.lastOrNull()?.isWhitespace() == true
            }
            val text = if (words.isNotEmpty()) words.joinToString(" ") { it.text }
            else unescape(TAG.replace(body, "")).replace(Regex("""\s+"""), " ").trim()
            if (text.isBlank()) continue
            val start = time(pa["begin"]) ?: words.firstOrNull()?.startMs ?: continue
            val end = time(pa["end"]) ?: words.lastOrNull()?.endMs ?: 0L
            if (words.isNotEmpty()) anyWords = true
            lines += ULine(start, end, text, words)
        }
        if (lines.isEmpty()) return null
        lines.sortBy { it.startMs }
        val fixed = lines.mapIndexed { i, l ->
            if (l.endMs > l.startMs) l else l.copy(endMs = minOf(lines.getOrNull(i + 1)?.startMs ?: (l.startMs + 4200), l.startMs + 6500))
        }
        val type = if (anyWords) (if (syllabic) SyncType.RICHSYNC else SyncType.WORDSYNC) else SyncType.LINESYNC
        return UnifiedLyrics(source, type, fixed)
    }
}

/** LRC / Enhanced LRC / duz metni birlesik modele cevirir. */
object UnifiedParsers {
    fun fromLrc(text: String, source: String): UnifiedLyrics? {
        val lines = Lrc.parse(text)
        if (lines.isEmpty()) return null
        val enhanced = lines.any { it.words != null }
        val u = lines.mapIndexed { i, l ->
            val end = minOf(lines.getOrNull(i + 1)?.t ?: (l.t + 4200), l.t + 6500)
            val ws = l.words.orEmpty().mapIndexed { j, w ->
                val we = l.words!!.getOrNull(j + 1)?.t ?: (w.t + 450)
                UWord(w.t, maxOf(we, w.t + 120), w.text.trim())
            }.filter { it.text.isNotEmpty() }
            ULine(l.t, end, l.text, ws)
        }
        return UnifiedLyrics(source, if (enhanced) SyncType.WORDSYNC else SyncType.LINESYNC, u)
    }

    fun fromPlain(text: String, source: String): UnifiedLyrics? {
        val rows = text.lines().map { it.trim() }
        if (rows.none { it.isNotEmpty() }) return null
        return UnifiedLyrics(source, SyncType.PLAIN, rows.map { ULine(0, 0, it, estimated = true) })
    }
}
