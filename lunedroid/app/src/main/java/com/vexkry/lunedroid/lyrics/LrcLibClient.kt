package com.vexkry.lunedroid.lyrics

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * lrclib.net istemcisi (API anahtari gerekmez). 3 asamali akilli arama:
 * (1) ham baslik+sanatci+sure -> (2) temizlenmis baslik -> (3) /api/search bulanik skorlama.
 * Butun cagrilar IO thread'inde yapilmalidir.
 */
class LrcLibClient {
    class Result(val lyrics: Lyrics?, val offline: Boolean)

    /** 5 sn zaman asimi, LuneDroid/4.0 User-Agent, 429 Retry-After + ustel geri cekilme (Http.get). */
    private fun get(path: String, params: Map<String, String?>): Any? {
        val r = Http.get("https://lrclib.net/api/$path?" + Http.q(params))
        val body = r.body ?: return null
        return if (body.trimStart().startsWith("[")) JSONArray(body) else JSONObject(body)
    }

    fun toLyrics(o: JSONObject): Lyrics? {
        if (o.optBoolean("instrumental")) return Lyrics(LyricsKind.INSTRUMENTAL, emptyList(), "lrclib")
        val synced = o.optString("syncedLyrics").takeIf { o.has("syncedLyrics") && !o.isNull("syncedLyrics") && it.isNotBlank() }
        if (synced != null) {
            val lines = Lrc.parse(synced)
            if (lines.isNotEmpty()) return Lyrics(if (lines.any { it.words != null }) LyricsKind.ENHANCED else LyricsKind.SYNCED, lines, "lrclib")
        }
        val plain = o.optString("plainLyrics").takeIf { o.has("plainLyrics") && !o.isNull("plainLyrics") && it.isNotBlank() }
        return plain?.let { Lyrics(LyricsKind.PLAIN, Lrc.plain(it), "lrclib") }
    }

    private fun ratio(a: String, b: String): Double {
        if (a.isEmpty() && b.isEmpty()) return 1.0
        // Levenshtein tabanli benzerlik
        val d = Array(a.length + 1) { IntArray(b.length + 1) }
        for (i in 0..a.length) d[i][0] = i
        for (j in 0..b.length) d[0][j] = j
        for (i in 1..a.length) for (j in 1..b.length)
            d[i][j] = min(min(d[i - 1][j] + 1, d[i][j - 1] + 1), d[i - 1][j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
        return 1.0 - d[a.length][b.length].toDouble() / max(a.length, b.length)
    }

    private fun score(o: JSONObject, title: String, artist: String, dur: Double): Double {
        val t = ratio(Lrc.norm(Lrc.sanitizeTitle(o.optString("trackName"))), Lrc.norm(title))
        val a = ratio(Lrc.norm(Lrc.sanitizeArtist(o.optString("artistName"))), Lrc.norm(artist))
        var s = 0.55 * t + 0.30 * a
        val d = o.optDouble("duration", 0.0)
        if (dur > 0 && d > 0) {
            val diff = abs(d - dur)
            s += when { diff <= 2 -> 0.15; diff <= 5 -> 0.09; diff <= 10 -> 0.03; diff > 25 -> -0.15; else -> 0.0 }
        }
        if (o.has("syncedLyrics") && !o.isNull("syncedLyrics")) s += 0.05
        return s
    }

    private val STAMP = Regex("""\[[^\]]*]|<[^>]*>""")
    private fun fingerprint(o: JSONObject): String {
        val t = o.optString("syncedLyrics").takeIf { o.has("syncedLyrics") && !o.isNull("syncedLyrics") && it.isNotBlank() }
            ?: o.optString("plainLyrics")
        return Lrc.norm(STAMP.replace(t, " ")).take(220)
    }

    /**
     * COGUNLUK OYU: ayni sarkinin bircok kullanici yuklemesi var, bazilari yanlis. Baslik/sanatci/sure (±4 sn) eslesen
     * adaylardan metni digerlerine en cok benzeyen secilir; reddedilen surumler (yanlis soz) atlanir.
     */
    fun consensus(pool: List<JSONObject>, title: String, artist: String, dur: Double, rejected: Set<String>): JSONObject? {
        val seen = HashSet<String>()
        val cands = ArrayList<Triple<JSONObject, Double, String>>()
        for (o in pool) {
            val rid = "lrclib:" + o.optLong("id")
            if (!seen.add(rid) || rid in rejected || toLyrics(o) == null) continue
            val sc = score(o, title, artist, dur)
            if (sc < 0.62) continue
            val d = o.optDouble("duration", 0.0)
            if (dur > 0 && d > 0 && abs(d - dur) > 4) continue
            cands += Triple(o, sc, fingerprint(o))
        }
        if (cands.size <= 1) return cands.firstOrNull()?.first
        var best: JSONObject? = null; var bestV = -1.0
        for ((i, c) in cands.withIndex()) {
            val sims = cands.withIndex().filter { it.index != i }.map { ratio(c.third, it.value.third) }
            val v = c.second + 0.6 * sims.average() + if (o(c.first)) 0.05 else 0.0
            if (v > bestV) { bestV = v; best = c.first }
        }
        return best
    }
    private fun o(x: JSONObject) = x.has("syncedLyrics") && !x.isNull("syncedLyrics")

    fun search(title: String, artist: String, album: String, durationSec: Double, rejected: Set<String> = emptySet()): Result {
        val dur = if (durationSec > 0) Math.round(durationSec).toString() else null
        val cTitle = Lrc.sanitizeTitle(title).ifEmpty { title }
        val cArtist = Lrc.sanitizeArtist(artist).ifEmpty { artist }
        var attempts = 0; var failures = 0
        fun attempt(path: String, p: Map<String, String?>): Any? {
            attempts++
            return try { get(path, p) } catch (e: IOException) { failures++; null }
        }
        val pool = ArrayList<JSONObject>()
        (attempt("get", mapOf("track_name" to title, "artist_name" to artist, "album_name" to album, "duration" to dur)) as? JSONObject)?.let { pool += it }
        if (cTitle != title || cArtist != artist)
            (attempt("get", mapOf("track_name" to cTitle, "artist_name" to cArtist, "duration" to dur)) as? JSONObject)?.let { pool += it }
        for (p in listOf(mapOf("track_name" to cTitle, "artist_name" to cArtist), mapOf("q" to "$cTitle $cArtist".trim())))
            (attempt("search", p) as? JSONArray)?.let { arr -> for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { pool += it } }
        if (pool.isEmpty()) (attempt("search", mapOf("q" to cTitle)) as? JSONArray)?.let { arr -> for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { pool += it } }
        val best = consensus(pool, cTitle, cArtist, durationSec, rejected)
        if (best != null) return Result(toLyrics(best)?.copy(rid = "lrclib:" + best.optLong("id")), false)
        return Result(null, attempts > 0 && failures == attempts)
    }
}
