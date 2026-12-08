package com.vexkry.lunedroid.lyrics

import android.content.Context
import com.vexkry.lunedroid.data.Settings
import com.vexkry.lunedroid.media.MediaTracker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.security.MessageDigest

data class LyricsState(
    val key: String = "",
    val loading: Boolean = false,
    val lyrics: Lyrics = Lyrics.NONE,
    val offline: Boolean = false,
    val songOffsetMs: Int = 0,
) {
    /** Duz (zamansiz) sozler icin sarki suresine yayilmis tahmini zaman cizelgesi */
    fun timeline(durationMs: Long): List<LyricLine> {
        val l = lyrics
        if (l.kind != LyricsKind.PLAIN) return l.lines
        val n = l.lines.size.coerceAtLeast(1)
        val total = (if (durationMs > 0) durationMs else n * 3500L) * 0.94
        return l.lines.mapIndexed { i, ln -> LyricLine((i.toDouble() / n * total).toLong(), ln.text) }
    }
}

/** Parca degisince sozleri getirir (SQLite -> Better Lyrics -> LRCLIB). Ana thread'i bloklamaz. */
class LyricsRepository(context: Context, private val media: MediaTracker, @Suppress("unused") private val settings: Settings, private val scope: CoroutineScope) {
    private val cache = LyricsCache(context)
    /** Onbellek -> Better Lyrics -> LRCLIB */
    private val chain = LyricsFallbackChain(listOf(BetterLyricsProvider(), LrcLibProvider()))
    private val _state = MutableStateFlow(LyricsState())
    val state: StateFlow<LyricsState> = _state
    private var job: Job? = null

    init {
        scope.launch {
            media.state.distinctUntilChangedBy { it.trackKey + "|" + (it.durationMs > 0) }.collect { m ->
                if (!m.active) { job?.cancel(); _state.value = LyricsState(); return@collect }
                load(m.title, m.artist, m.album, m.durationMs)
            }
        }
    }

    private fun keyOf(title: String, artist: String): String {
        val base = Lrc.norm(Lrc.sanitizeTitle(title)) + "|" + Lrc.norm(Lrc.sanitizeArtist(artist))
        return MessageDigest.getInstance("SHA-1").digest(base.toByteArray()).joinToString("") { "%02x".format(it) }.take(20)
    }

    private fun load(title: String, artist: String, album: String, durationMs: Long, force: Boolean = false) {
        val key = keyOf(title, artist)
        lastQuery = Triple(title, artist, album); lastDur = durationMs
        if (!force && _state.value.key == key && _state.value.lyrics.synced && !_state.value.loading) return
        job?.cancel()
        job = scope.launch {
            val offset = withContext(Dispatchers.IO) { cache.offset(key) }
            val cached = withContext(Dispatchers.IO) { cache.get(key) }
            if (cached != null) { _state.value = LyricsState(key, false, cached, false, offset); return@launch }
            _state.value = LyricsState(key, true, Lyrics.NONE, false, offset)
            val res = withContext(Dispatchers.IO) { runCatching { chain.resolve(title, artist, album, durationMs / 1000.0, cache.rejects(key)) }.getOrElse { LyricsFallbackChain.Result(null, true, emptyList()) } }
            val lyr = res.lyrics ?: Lyrics.NONE
            if (res.lyrics != null || !res.offline) withContext(Dispatchers.IO) { cache.put(key, lyr, res.lyrics != null) }
            _state.value = LyricsState(key, false, lyr, res.offline && res.lyrics == null, offset)
        }
    }

    private var lastQuery: Triple<String, String, String>? = null
    private var lastDur = 0L

    /** "Yanlis soz": mevcut surumu reddet, onbellegi sil ve bir sonraki en guvenilir surumu getir. */
    fun reportWrong() {
        val st = _state.value; val q = lastQuery ?: return
        if (st.key.isEmpty()) return
        val rid = st.lyrics.rid.ifEmpty { st.lyrics.source.ifEmpty { "unknown" } }
        scope.launch {
            withContext(Dispatchers.IO) { cache.reject(st.key, rid) }
            _state.value = st.copy(lyrics = Lyrics.NONE)
            load(q.first, q.second, q.third, lastDur, force = true)
        }
    }

    /** Sarki bazli ofset (+ deger sozleri one alir). */
    fun nudgeOffset(deltaMs: Int) = setOffset(_state.value.songOffsetMs + deltaMs)
    fun setOffset(ms: Int) {
        val v = ms.coerceIn(-2000, 2000)
        val key = _state.value.key
        if (key.isEmpty()) return
        _state.value = _state.value.copy(songOffsetMs = v)
        scope.launch(Dispatchers.IO) { cache.setOffset(key, v) }
    }

}
