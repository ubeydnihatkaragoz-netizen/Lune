package com.vexkry.lunedroid.lyrics

/** Bir soz satiri. words != null ise Enhanced LRC (<mm:ss.xx> kelime zamanlari) vardir. */
/** e: kaynagin verdigi gercek kelime bitisi (TTML end); bilinmiyorsa -1. */
data class LyricWord(val t: Long, val text: String, val e: Long = -1L)
data class LyricLine(val t: Long, val text: String, val words: List<LyricWord>? = null)

enum class LyricsKind { SYNCED, ENHANCED, PLAIN, INSTRUMENTAL, NONE }

data class Lyrics(val kind: LyricsKind, val lines: List<LyricLine>, val source: String = "", val syncType: SyncType? = null, val rid: String = "") {
    val sync: SyncType get() = syncType ?: when (kind) { LyricsKind.ENHANCED -> SyncType.WORDSYNC; LyricsKind.SYNCED -> SyncType.LINESYNC; else -> SyncType.PLAIN }
    val synced: Boolean get() = (kind == LyricsKind.SYNCED || kind == LyricsKind.ENHANCED || kind == LyricsKind.PLAIN) && lines.isNotEmpty()
    companion object { val NONE = Lyrics(LyricsKind.NONE, emptyList()) }
}

object Lrc {
    private val TS = Regex("""\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?]""")
    private val WORD_TS = Regex("""<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>""")

    private fun ms(m: MatchResult): Long {
        val g = m.groupValues
        val frac = g[3].padEnd(3, '0').take(3).toLongOrNull() ?: 0L
        return (g[1].toLong() * 60 + g[2].toLong()) * 1000 + frac
    }

    /** Standart [mm:ss.xx] + Enhanced <mm:ss.xx> kelime zaman damgalari. */
    fun parse(text: String): List<LyricLine> {
        val out = ArrayList<LyricLine>()
        for (raw0 in text.lineSequence()) {
            val raw = raw0.trim()
            val stamps = ArrayList<Long>()
            var pos = 0
            while (true) {
                val m = TS.find(raw, pos)?.takeIf { it.range.first == pos } ?: break
                stamps += ms(m); pos = m.range.last + 1
            }
            if (stamps.isEmpty()) continue
            val body = raw.substring(pos)
            var words: List<LyricWord>? = null
            val clean: String
            if (WORD_TS.containsMatchIn(body)) {
                val ws = ArrayList<LyricWord>()
                var cursor = 0; var cur = stamps[0]
                for (m in WORD_TS.findAll(body)) {
                    val chunk = body.substring(cursor, m.range.first)
                    if (chunk.isNotBlank()) ws += LyricWord(cur, chunk)
                    cur = ms(m); cursor = m.range.last + 1
                }
                val tail = body.substring(cursor)
                if (tail.isNotBlank()) ws += LyricWord(cur, tail)
                clean = ws.joinToString("") { it.text }.trim()
                words = ws.ifEmpty { null }
            } else clean = body.trim()
            for (t in stamps) {
                val shift = t - stamps[0]
                out += LyricLine(t, clean, words?.map { LyricWord(it.t + shift, it.text) })
            }
        }
        out.sortBy { it.t }
        return out
    }

    fun plain(text: String): List<LyricLine> = text.lines().map { LyricLine(0, it.trim()) }

    // ---------------- baslik / sanatci temizleyici ----------------
    private const val NOISE = "remaster(?:ed)?(?:\\s*\\d{2,4})?|\\d{4}\\s*remaster(?:ed)?|feat\\.?[^)\\]]*|ft\\.?[^)\\]]*|featuring[^)\\]]*|" +
        "official(?:\\s+(?:music\\s+)?(?:video|audio|lyric\\s+video|visualizer))?|music\\s+video|lyric(?:s)?(?:\\s+video)?|" +
        "video|audio|visuali[sz]er|hd|hq|4k|radio\\s*edit|radio\\s*version|single\\s*version|album\\s*version|" +
        "slowed(?:\\s*(?:\\+|and|&)?\\s*reverb)?|sped\\s*up|reverb|nightcore|bass\\s*boosted|" +
        "live(?:\\s+(?:at|from|in)[^)\\]]*)?|acoustic(?:\\s+version)?|explicit|clean|deluxe(?:\\s+edition)?|" +
        "extended(?:\\s+(?:mix|version))?|original\\s+mix|with\\s+lyrics|prod\\.?[^)\\]]*"
    private val BRACKETED = Regex("""[(\[{]\s*(?:$NOISE)(?:\s+(?:version|edit|mix))?\s*[)\]}]""", RegexOption.IGNORE_CASE)
    private val DASH_TAIL = Regex("""\s+[-–—]\s+(?:$NOISE)(?:\s+(?:version|edit|mix))?(?:\s+[-–—].*)?\s*$""", RegexOption.IGNORE_CASE)
    private val INLINE_FEAT = Regex("""\s+(?:feat\.?|ft\.?|featuring)\s+.+$""", RegexOption.IGNORE_CASE)
    private val ARTIST_SPLIT = Regex("""\s*(?:,|&|;|\band\b|\bve\b|\bx\b|/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*""", RegexOption.IGNORE_CASE)

    fun sanitizeTitle(title: String): String {
        var t = title
        repeat(3) {
            val before = t
            t = BRACKETED.replace(t, " ")
            t = DASH_TAIL.replace(t, "")
            if (t == before) return@repeat
        }
        t = INLINE_FEAT.replace(t, "")
        t = t.replace(Regex("""\s+[-–—]\s*$"""), "")
        return t.replace(Regex("""\s+"""), " ").trim()
    }

    fun sanitizeArtist(artist: String): String {
        val t = artist.replace(Regex("""\s*-\s*topic\s*$""", RegexOption.IGNORE_CASE), "").trim()
        val first = ARTIST_SPLIT.split(t, 2).first().replace(Regex("vevo$", RegexOption.IGNORE_CASE), "").trim()
        return first.ifEmpty { t }
    }

    fun norm(s: String): String = s.lowercase(java.util.Locale.ROOT).replace(Regex("""[^\p{L}\p{N}\s]"""), " ").replace(Regex("""\s+"""), " ").trim()
}
