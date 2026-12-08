package com.vexkry.lunedroid.media

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationManagerCompat
import androidx.palette.graphics.Palette
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

data class Palette3(val primary: Int, val secondary: Int, val deep: Int) {
    companion object { val DEFAULT = Palette3(0xFFE4572E.toInt(), 0xFFFFFFFF.toInt(), 0xFF120A08.toInt()) }
}

data class MediaState(
    val active: Boolean = false,
    val title: String = "",
    val artist: String = "",
    val album: String = "",
    val durationMs: Long = 0,
    val art: Bitmap? = null,
    val palette: Palette3 = Palette3.DEFAULT,
    val playing: Boolean = false,
    /** Son bildirilen konum ve o anin elapsedRealtime degeri: aradaki sure hiz ile enterpole edilir. */
    val positionMs: Long = 0,
    val positionAt: Long = 0,
    val speed: Float = 1f,
    val appLabel: String = "",
    val packageName: String = "",
) {
    val trackKey: String get() = "$packageName|$title|$artist"

    /** Milisaniye hassasiyetinde enterpole konum (her karede cagrilabilir, ayirma yapmaz). */
    fun positionNow(nowElapsed: Long = SystemClock.elapsedRealtime()): Long {
        if (!playing) return positionMs
        val p = positionMs + ((nowElapsed - positionAt) * speed).toLong()
        return if (durationMs > 0) p.coerceIn(0, durationMs) else p.coerceAtLeast(0)
    }
}

/**
 * MediaSessionManager ile aktif oturumlari izler; PLAYING olan oturumu onceliklendirir.
 * Bildirim erisimi yoksa sessizce bos durumda kalir (cokmez).
 */
class MediaTracker(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    private val msm = context.getSystemService(MediaSessionManager::class.java)
    private val component = ComponentName(context, MediaListenerService::class.java)
    private val _state = MutableStateFlow(MediaState())
    val state: StateFlow<MediaState> = _state

    private var controller: MediaController? = null
    private var listening = false
    private var lastArtId = 0
    private var lastPalette = Palette3.DEFAULT

    fun hasAccess(): Boolean = NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)

    private val sessionsListener = MediaSessionManager.OnActiveSessionsChangedListener { list -> choose(list.orEmpty()) }

    private val callback = object : MediaController.Callback() {
        override fun onPlaybackStateChanged(state: PlaybackState?) { publish() }
        override fun onMetadataChanged(metadata: MediaMetadata?) { publish() }
        override fun onSessionDestroyed() { refresh() }
    }

    /** Bildirim erisimi degistiginde / uygulama one geldiginde cagrilir. */
    fun refresh() {
        main.post {
            if (!hasAccess()) { detach(); stopListening(); _state.value = MediaState(); return@post }
            try {
                if (!listening) { msm.addOnActiveSessionsChangedListener(sessionsListener, component, main); listening = true }
                choose(msm.getActiveSessions(component))
            } catch (e: SecurityException) {
                listening = false
                _state.value = MediaState()
            }
        }
    }

    private fun stopListening() {
        if (listening) runCatching { msm.removeOnActiveSessionsChangedListener(sessionsListener) }
        listening = false
    }

    private fun choose(list: List<MediaController>) {
        val playing = list.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
        val pick = playing
            ?: list.firstOrNull { it.packageName == controller?.packageName && it.metadata != null }
            ?: list.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PAUSED && it.metadata != null }
            ?: list.firstOrNull { it.metadata != null }
        if (pick?.sessionToken != controller?.sessionToken) {
            detach()
            controller = pick
            pick?.registerCallback(callback, main)
        }
        publish()
    }

    private fun detach() {
        controller?.unregisterCallback(callback)
        controller = null
    }

    private fun publish() {
        val c = controller
        val md = c?.metadata
        val title = md?.getString(MediaMetadata.METADATA_KEY_TITLE).orEmpty()
        if (c == null || md == null || title.isBlank()) { _state.value = MediaState(); return }
        val pb = c.playbackState
        val art = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
            ?: md.getBitmap(MediaMetadata.METADATA_KEY_ART)
            ?: md.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)
        val artId = art?.let { System.identityHashCode(it) * 31 + it.width } ?: 0
        if (artId != lastArtId) {
            lastArtId = artId
            lastPalette = art?.let { paletteOf(it) } ?: Palette3.DEFAULT
        }
        val playing = pb?.state == PlaybackState.STATE_PLAYING
        val now = SystemClock.elapsedRealtime()
        val obsAt = pb?.lastPositionUpdateTime?.takeIf { it > 0 } ?: now
        val speed = pb?.playbackSpeed?.takeIf { it > 0f } ?: 1f
        val obsRaw = pb?.position?.coerceAtLeast(0) ?: 0
        // gozlenen konumu "simdi"ye tasi, ayni parca + oynuyor + ayni hizdaysa drift tiers ile duzelt
        var posMs = obsRaw; var posAt = obsAt
        val prev = _state.value
        if (playing && prev.active && prev.playing && prev.title == title && prev.packageName == c.packageName && prev.speed == speed) {
            val observedNow = obsRaw + ((now - obsAt) * speed).toLong()
            val fix = PlaybackClock.correct(prev.positionNow(now), observedNow)
            posMs = fix.positionMs; posAt = now
        }
        _state.value = MediaState(
            active = true,
            title = title,
            artist = md.getString(MediaMetadata.METADATA_KEY_ARTIST)
                ?: md.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST).orEmpty(),
            album = md.getString(MediaMetadata.METADATA_KEY_ALBUM).orEmpty(),
            durationMs = md.getLong(MediaMetadata.METADATA_KEY_DURATION).coerceAtLeast(0),
            art = art,
            palette = lastPalette,
            playing = playing,
            positionMs = posMs,
            positionAt = posAt,
            speed = speed,
            appLabel = labelOf(c.packageName),
            packageName = c.packageName,
        )
    }

    private fun labelOf(pkg: String): String = runCatching {
        val pm = context.packageManager
        val info = if (Build.VERSION.SDK_INT >= 33) pm.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))
        else @Suppress("DEPRECATION") pm.getApplicationInfo(pkg, 0)
        pm.getApplicationLabel(info).toString()
    }.getOrDefault(pkg)

    private fun paletteOf(bmp: Bitmap): Palette3 = runCatching {
        val p = Palette.from(bmp).maximumColorCount(16).generate()
        val prim = (p.vibrantSwatch ?: p.lightVibrantSwatch ?: p.dominantSwatch)?.rgb ?: Palette3.DEFAULT.primary
        val sec = (p.lightVibrantSwatch ?: p.mutedSwatch ?: p.lightMutedSwatch)?.rgb ?: 0xFFFFFFFF.toInt()
        val deep = (p.darkMutedSwatch ?: p.darkVibrantSwatch)?.rgb ?: Palette3.DEFAULT.deep
        Palette3(prim, sec, deep)
    }.getOrDefault(Palette3.DEFAULT)

    // ---------------- komutlar ----------------
    fun playPause() { controller?.let { if (it.playbackState?.state == PlaybackState.STATE_PLAYING) it.transportControls.pause() else it.transportControls.play() } }
    fun next() { controller?.transportControls?.skipToNext() }
    fun previous() { controller?.transportControls?.skipToPrevious() }
    fun seekTo(ms: Long) { controller?.transportControls?.seekTo(ms.coerceAtLeast(0)) }
}
