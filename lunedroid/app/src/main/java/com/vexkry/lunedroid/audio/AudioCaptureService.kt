package com.vexkry.lunedroid.audio

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.content.IntentCompat
import com.vexkry.lunedroid.LuneApp
import com.vexkry.lunedroid.MainActivity
import com.vexkry.lunedroid.R

/**
 * MediaProjection + AudioPlaybackCapture (Android 10+): USAGE_MEDIA / USAGE_GAME / USAGE_UNKNOWN seslerini yakalar.
 * Not: Uygulamalar allowAudioPlaybackCapture=false ile yakalanmayi reddedebilir; o zaman veri sessiz gelir
 * ve AudioEngine otomatik olarak Visualizer yedegine / sessiz moda doner.
 */
class AudioCaptureService : Service() {
    companion object {
        private const val TAG = "LuneCapture"
        private const val NOTIF_ID = 41
        const val ACTION_START = "lune.capture.START"
        const val ACTION_STOP = "lune.capture.STOP"
        const val EXTRA_CODE = "code"
        const val EXTRA_DATA = "data"
        @Volatile var running = false; private set

        fun start(context: Context, resultCode: Int, data: Intent) {
            val i = Intent(context, AudioCaptureService::class.java).setAction(ACTION_START).putExtra(EXTRA_CODE, resultCode).putExtra(EXTRA_DATA, data)
            context.startForegroundService(i)
        }
        fun stop(context: Context) { context.startService(Intent(context, AudioCaptureService::class.java).setAction(ACTION_STOP)) }
    }

    private var projection: MediaProjection? = null
    private var projectionCallback: MediaProjection.Callback? = null
    /** Idempotent temizlik bayragi: onStop() + ACTION_STOP + onDestroy ayni anda gelse bile tek kez calisir. */
    private val stopped = java.util.concurrent.atomic.AtomicBoolean(true)
    private var record: AudioRecord? = null
    private var worker: Thread? = null
    @Volatile private var loop = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { stopEverything(); return START_NOT_STICKY }
        // Android 14+: MediaProjection token'i TEK KULLANIMLIK. Yeni onay geldiyse once eski oturumu temizce kapat.
        if (!stopped.get()) releaseCapture()
        // Android 14+: getMediaProjection() oncesinde on plan servis tipi mediaProjection ile baslatilmis olmali
        startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        val code = intent?.getIntExtra(EXTRA_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
        val data = intent?.let { IntentCompat.getParcelableExtra(it, EXTRA_DATA, Intent::class.java) }
        if (code != Activity.RESULT_OK || data == null || !beginCapture(code, data)) {
            stopEverything()
        }
        return START_NOT_STICKY
    }

    private fun beginCapture(code: Int, data: Intent): Boolean {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false
        return try {
            val mpm = getSystemService(MediaProjectionManager::class.java)
            val mp = mpm.getMediaProjection(code, data) ?: return false   // token burada tuketilir; tekrar kullanilmaz
            val cb = object : MediaProjection.Callback() {
                // ekran kilidi / kullanici "paylasimi durdur" / sistem iptali -> yumusak yedege (Visualizer) gec
                override fun onStop() { stopEverything() }
            }
            mp.registerCallback(cb, Handler(Looper.getMainLooper()))   // Android 14: createVirtualDisplay/AudioRecord oncesi zorunlu
            projection = mp; projectionCallback = cb
            stopped.set(false)
            val config = AudioPlaybackCaptureConfiguration.Builder(mp)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()
            val rate = 44100
            val minBuf = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val rec = AudioRecord.Builder()
                .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build())
                .setBufferSizeInBytes(maxOf(minBuf, 8192))
                .setAudioPlaybackCaptureConfig(config)
                .build()
            if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return false }
            record = rec
            rec.startRecording()
            loop = true; running = true
            val engine = LuneApp.instance.audio
            engine.onCaptureStarted()
            worker = Thread({
                val buf = ShortArray(1024)
                while (loop) {
                    val n = rec.read(buf, 0, buf.size)
                    if (n > 0) engine.feedPcm(buf, n, rate) else if (n < 0) break
                }
            }, "lune-capture").also { it.start() }
            true
        } catch (t: Throwable) {
            Log.w(TAG, "Ses yakalama baslatilamadi", t)
            false
        }
    }

    /** Kaynaklari birak (servisi kapatmadan). Idempotent. */
    private fun releaseCapture() {
        if (!stopped.compareAndSet(false, true)) return
        loop = false
        runCatching { worker?.join(300) }
        worker = null
        runCatching { record?.stop() }
        runCatching { record?.release() }
        record = null
        val mp = projection; projection = null
        projectionCallback?.let { cb -> runCatching { mp?.unregisterCallback(cb) } }
        projectionCallback = null
        runCatching { mp?.stop() }               // unregister sonrasi: onStop() tekrar tetiklenmez
        running = false
        LuneApp.instance.audio.onCaptureStopped()
    }

    /** Tam durdurma: kaynaklar + on plan bildirimi + servis. Birden fazla cagrilabilir. */
    private fun stopEverything() {
        releaseCapture()
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        stopSelf()
    }

    override fun onDestroy() { releaseCapture(); super.onDestroy() }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, AudioCaptureService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, LuneApp.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_lune)
            .setContentTitle("LuneDroid ses analizi")
            .setContentText("Spektrum için medya sesi dinleniyor")
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Durdur", stop).build())
            .setOngoing(true)
            .also { if (Build.VERSION.SDK_INT >= 31) it.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }
            .build()
    }
}
