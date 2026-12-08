package com.vexkry.lunedroid

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import com.vexkry.lunedroid.audio.AudioEngine
import com.vexkry.lunedroid.data.Settings
import com.vexkry.lunedroid.lyrics.LyricsRepository
import com.vexkry.lunedroid.media.MediaTracker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** Uygulama genelindeki tekil motorlar (medya, soz, ses, ayarlar). */
class LuneApp : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    lateinit var settings: Settings; private set
    lateinit var media: MediaTracker; private set
    lateinit var lyrics: LyricsRepository; private set
    val audio = AudioEngine()

    override fun onCreate() {
        super.onCreate()
        instance = this
        settings = Settings(this)
        media = MediaTracker(this)
        lyrics = LyricsRepository(this, media, settings, scope)
        audio.start(this)
        scope.launch { media.state.collect { audio.musicPlaying = it.playing } }
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "LuneDroid servisleri", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Ses yakalama ve yüzen söz kapsülü"
                setShowBadge(false)
            }
        )
    }

    companion object {
        const val CHANNEL = "lune_services"
        lateinit var instance: LuneApp; private set
    }
}
