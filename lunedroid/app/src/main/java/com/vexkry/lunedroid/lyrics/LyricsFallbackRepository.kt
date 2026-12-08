package com.vexkry.lunedroid.lyrics

import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Coklu kaynakli soz zinciri: (1) SQLite onbellek [LyricsRepository] -> (2) Better Lyrics (TTML kelime/hece) -> (3) LRCLIB.
 * - Her saglayici izole: 5 sn zaman asimi; hata/401/403/404/429 zinciri kesmez, sonrakine gecilir.
 * - Better Lyrics anahtarsiz cagrilir (yalnizca sunucu onbellegindeki parcalar doner). Gizli anahtar kodda tutulmaz.
 * - LastWaveLyricsAPI: herkese acik dogrulanabilir bir uc nokta bulunamadigi icin eklenmedi.
 * Tum cagrilar IO thread'inde yapilmalidir.
 */
interface LyricsProvider {
    val name: String
    fun fetch(title: String, artist: String, album: String, durationSec: Double, rejected: Set<String> = emptySet()): Lyrics?
}

object Http {
    const val UA = "LuneDroid/4.0 (https://github.com/vexkry/lunedroid)"
    class Resp(val code: Int, val body: String?)

    /** 429/503 icin Retry-After (yoksa 0.6s, 1.2s ...) ile ustel geri cekilme. */
    fun get(url: String, tries: Int = 3, headers: Map<String, String> = emptyMap()): Resp {
        var delay = 600L
        repeat(tries) { attempt ->
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 5000; conn.readTimeout = 5000
            conn.setRequestProperty("User-Agent", UA)
            headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
            try {
                val code = conn.responseCode
                if ((code == 429 || code == 503) && attempt < tries - 1) {
                    val ra = conn.getHeaderField("Retry-After")?.toDoubleOrNull()
                    Thread.sleep(((ra?.times(1000))?.toLong() ?: delay).coerceAtMost(8000))
                    delay *= 2
                    return@repeat
                }
                val body = if (code == 200) conn.inputStream.bufferedReader().use { it.readText() } else null
                return Resp(code, body)
            } finally { conn.disconnect() }
        }
        return Resp(429, null)
    }

    fun q(params: Map<String, String?>) = params.filterValues { !it.isNullOrBlank() }.entries
        .joinToString("&") { (k, v) -> "$k=" + URLEncoder.encode(v, "UTF-8") }
}

class BetterLyricsProvider : LyricsProvider {
    override val name = "betterlyrics"
    override fun fetch(title: String, artist: String, album: String, durationSec: Double, rejected: Set<String>): Lyrics? {
        if ("betterlyrics" in rejected) return null
        val url = "https://api.betterlyrics.org/getLyrics?" + Http.q(mapOf(
            "s" to title, "a" to artist, "al" to album.ifBlank { " " }, "d" to Math.round(durationSec).toString()))
        val r = Http.get(url, tries = 1)
        if (r.code != 200 || r.body == null) return null
        val ttml = runCatching { JSONObject(r.body).optString("ttml") }.getOrNull().orEmpty()
        return Ttml.parse(ttml, name)?.takeIf { it.lines.isNotEmpty() }?.toLyrics()?.copy(rid = "betterlyrics")
    }
}

class LrcLibProvider(private val client: LrcLibClient = LrcLibClient()) : LyricsProvider {
    override val name = "lrclib"
    var lastOffline = false; private set
    override fun fetch(title: String, artist: String, album: String, durationSec: Double, rejected: Set<String>): Lyrics? {
        val r = client.search(title, artist, album, durationSec, rejected)
        lastOffline = r.offline
        return r.lyrics
    }
}

/** Saglayicilari sirayla dener; biri dusse bile zincir devam eder. */
class LyricsFallbackChain(private val providers: List<LyricsProvider>) {
    class Result(val lyrics: Lyrics?, val offline: Boolean, val tried: List<String>)

    fun resolve(title: String, artist: String, album: String, durationSec: Double, rejected: Set<String> = emptySet()): Result {
        val tried = ArrayList<String>()
        var offline = false
        for (p in providers) {
            val lyr = try { p.fetch(title, artist, album, durationSec, rejected) } catch (t: Throwable) {
                Log.i("LuneLyrics", "${p.name} atlandi: ${t.message}"); null
            }
            tried += p.name
            if (lyr != null) return Result(lyr, false, tried)
            if (p is LrcLibProvider) offline = p.lastOffline
        }
        return Result(null, offline, tried)
    }
}
