package com.vexkry.lunedroid.audio

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.audiofx.Visualizer
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin

enum class AudioSource(val label: String) {
    CAPTURE("Sistem sesi (AudioPlaybackCapture)"),
    VISUALIZER("Visualizer (yedek)"),
    IDLE("Sessiz mod"),
}

/**
 * Sese duyarli DSP: 64 logaritmik bant (20 Hz - 16 kHz) + sub_bass / mid / high.
 * Kaynak onceligi: AudioPlaybackCapture > Visualizer(0) > guvenli sessiz mod. Hicbir durumda cokmez.
 * Calisma: ayri "lune-audio" thread'inde ~60 Hz. UI her karede [bands] dizisini kilitsiz okur.
 */
class AudioEngine {
    companion object {
        const val BANDS = 64
        private const val N = 2048
        private const val ATTACK = 0.58f
        private const val RELEASE = 0.15f
        private const val B_ATTACK = 0.45f
        private const val B_RELEASE = 0.12f
        private const val FLOOR = 0.03f
        private const val TAG = "LuneAudio"
    }

    private val _source = MutableStateFlow(AudioSource.IDLE)
    val source: StateFlow<AudioSource> = _source

    /** Yumusatilmis ciktilar (UI okur). Dizi referansi her tikte degisir: yirtilma yok. */
    @Volatile var bands: FloatArray = FloatArray(BANDS) { FLOOR }; private set
    @Volatile var sub = 0f; private set
    @Volatile var mid = 0f; private set
    @Volatile var high = 0f; private set
    /** Medya caliyor mu (sessiz modda nefes alan dalga icin). */
    @Volatile var musicPlaying = false

    private lateinit var thread: HandlerThread
    private lateinit var handler: Handler
    private val fft = Fft(N)
    private val ring = FloatArray(N * 2)
    private var ringFill = 0
    private val ringLock = Any()
    @Volatile private var sampleRate = 44100
    @Volatile private var lastPcm = 0L
    @Volatile private var lastVisFft = 0L

    private val raw = FloatArray(BANDS)
    private val peak = FloatArray(BANDS) { 0.02f }
    private val smooth = FloatArray(BANDS)
    private val bPeak = floatArrayOf(0.02f, 0.02f, 0.02f)
    private val bSmooth = FloatArray(3)
    private val bRaw = FloatArray(3)
    private var visMag = FloatArray(0)
    private val visLock = Any()

    private var visualizer: Visualizer? = null
    private var appContext: Context? = null
    @Volatile private var captureActive = false

    fun start(context: Context) {
        appContext = context.applicationContext
        thread = HandlerThread("lune-audio").apply { start() }
        handler = Handler(thread.looper)
        handler.post(tick)
    }

    // ------------------------------------------------ kaynaklar
    /** AudioCaptureService PCM besler (mono float, -1..1). */
    fun feedPcm(buf: ShortArray, count: Int, rate: Int) {
        sampleRate = rate
        synchronized(ringLock) {
            if (count >= ring.size) {
                for (i in 0 until ring.size) ring[i] = buf[count - ring.size + i] / 32768f
                ringFill = ring.size
            } else {
                val keep = (ring.size - count).coerceAtMost(ringFill)
                System.arraycopy(ring, ringFill - keep, ring, 0, keep)
                for (i in 0 until count) ring[keep + i] = buf[i] / 32768f
                ringFill = keep + count
            }
        }
        lastPcm = SystemClock.elapsedRealtime()
    }

    fun onCaptureStarted() { captureActive = true; stopVisualizer(); _source.value = AudioSource.CAPTURE }
    fun onCaptureStopped() { captureActive = false; tryVisualizer() }

    /** RECORD_AUDIO izni varsa Visualizer(0) yedegini baslatir; olmazsa sessiz mod. */
    fun tryVisualizer() {
        handler.post {
            if (captureActive) return@post
            val ctx = appContext ?: return@post
            if (ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { _source.value = AudioSource.IDLE; return@post }
            if (visualizer != null) return@post
            try {
                val v = Visualizer(0)
                v.enabled = false
                v.captureSize = Visualizer.getCaptureSizeRange()[1].coerceAtMost(1024)
                v.setDataCaptureListener(object : Visualizer.OnDataCaptureListener {
                    override fun onWaveFormDataCapture(vis: Visualizer?, waveform: ByteArray?, samplingRate: Int) {}
                    override fun onFftDataCapture(vis: Visualizer?, data: ByteArray?, samplingRate: Int) {
                        if (data == null) return
                        val n = data.size / 2
                        synchronized(visLock) {
                            if (visMag.size != n) visMag = FloatArray(n)
                            visMag[0] = kotlin.math.abs(data[0].toFloat()) / 128f
                            for (k in 1 until n) {
                                val r = data[2 * k].toFloat(); val i = data[2 * k + 1].toFloat()
                                visMag[k] = kotlin.math.sqrt(r * r + i * i) / 128f
                            }
                        }
                        sampleRate = (samplingRate / 1000).takeIf { it > 0 } ?: 44100
                        lastVisFft = SystemClock.elapsedRealtime()
                    }
                }, Visualizer.getMaxCaptureRate(), false, true)
                v.enabled = true
                visualizer = v
                _source.value = AudioSource.VISUALIZER
            } catch (t: Throwable) {
                Log.i(TAG, "Visualizer kullanilamiyor: $t")
                visualizer = null
                _source.value = AudioSource.IDLE
            }
        }
    }

    private fun stopVisualizer() {
        handler.post { runCatching { visualizer?.enabled = false; visualizer?.release() }; visualizer = null }
    }

    // ------------------------------------------------ analiz
    private fun bandsFrom(mag: FloatArray, binHz: Float) {
        val lo = 20.0; val hi = 16000.0
        for (b in 0 until BANDS) {
            val f0 = lo * (hi / lo).pow(b.toDouble() / BANDS)
            val f1 = lo * (hi / lo).pow((b + 1).toDouble() / BANDS)
            val i0 = (f0 / binHz).toInt().coerceIn(0, mag.size - 1)
            val i1 = (f1 / binHz).toInt().coerceIn(i0, mag.size - 1)
            var m = 0f
            for (i in i0..i1) if (mag[i] > m) m = mag[i]
            raw[b] = m
        }
        fun range(a: Double, z: Double): Float {
            val i0 = (a / binHz).toInt().coerceIn(0, mag.size - 1); val i1 = (z / binHz).toInt().coerceIn(i0, mag.size - 1)
            var m = 0f; for (i in i0..i1) if (mag[i] > m) m = mag[i]; return m
        }
        bRaw[0] = range(20.0, 80.0); bRaw[1] = range(80.0, 250.0); bRaw[2] = range(4000.0, 16000.0)
    }

    private val tick = object : Runnable {
        override fun run() {
            val now = SystemClock.elapsedRealtime()
            var fresh = false
            try {
                if (captureActive && now - lastPcm < 150) {
                    var ok = false
                    synchronized(ringLock) { if (ringFill >= N) { fft.run(ring, ringFill - N); ok = true } }
                    if (ok) { bandsFrom(fft.mag, sampleRate.toFloat() / N); fresh = true }
                } else if (visualizer != null && now - lastVisFft < 250) {
                    synchronized(visLock) { if (visMag.isNotEmpty()) { bandsFrom(visMag, sampleRate.toFloat() / (visMag.size * 2)); fresh = true } }
                }
                val target = FloatArray(BANDS)
                val bTarget = FloatArray(3)
                if (fresh) {
                    var gmax = 0f
                    for (b in 0 until BANDS) { peak[b] = max(raw[b], peak[b] * 0.9965f).coerceAtLeast(0.02f); if (peak[b] > gmax) gmax = peak[b] }
                    for (b in 0 until BANDS) target[b] = (raw[b] / max(peak[b], 0.3f * gmax)).toDouble().pow(1.25).toFloat().coerceIn(0f, 1f)
                    for (i in 0 until 3) { bPeak[i] = max(bRaw[i], bPeak[i] * 0.9965f).coerceAtLeast(0.02f); bTarget[i] = (bRaw[i] / bPeak[i]).toDouble().pow(1.35).toFloat().coerceIn(0f, 1f) }
                } else if (musicPlaying && _source.value == AudioSource.IDLE) {
                    // guvenli sessiz mod: yalnizca nazik, organik bir nefes (sahte spektrum degil)
                    val t = now / 1000.0
                    for (b in 0 until BANDS) target[b] = (0.10 + 0.06 * sin(2 * PI * 0.35 * t + b * 0.25)).toFloat() * (1f - 0.4f * b / BANDS)
                    bTarget[0] = (0.25 + 0.15 * sin(2 * PI * 0.5 * t)).toFloat(); bTarget[1] = 0.2f; bTarget[2] = 0.15f
                }
                for (b in 0 until BANDS) { val k = if (target[b] > smooth[b]) ATTACK else RELEASE; smooth[b] += (target[b] - smooth[b]) * k }
                val out = FloatArray(BANDS)
                for (b in 0 until BANDS) {
                    val l = smooth[(b - 1).coerceAtLeast(0)]; val r = smooth[(b + 1).coerceAtMost(BANDS - 1)]
                    out[b] = max(FLOOR, 0.15f * l + 0.70f * smooth[b] + 0.15f * r)
                }
                bands = out
                for (i in 0 until 3) { val k = if (bTarget[i] > bSmooth[i]) B_ATTACK else B_RELEASE; bSmooth[i] += (bTarget[i] - bSmooth[i]) * k }
                sub = bSmooth[0]; mid = bSmooth[1]; high = bSmooth[2]
                if (!captureActive && visualizer == null && _source.value != AudioSource.IDLE) _source.value = AudioSource.IDLE
            } catch (t: Throwable) {
                Log.w(TAG, "analiz hatasi", t)
            }
            handler.postDelayed(this, 16)
        }
    }
}
