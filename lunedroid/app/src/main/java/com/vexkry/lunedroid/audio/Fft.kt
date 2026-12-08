package com.vexkry.lunedroid.audio

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** Yerinde, ayirma yapmayan radix-2 FFT (n = 2^k). Hann penceresi + genlik spektrumu. */
class Fft(val n: Int) {
    private val re = FloatArray(n)
    private val im = FloatArray(n)
    private val window = FloatArray(n) { (0.5 - 0.5 * cos(2 * PI * it / (n - 1))).toFloat() }
    private val cosT = FloatArray(n / 2) { cos(-2 * PI * it / n).toFloat() }
    private val sinT = FloatArray(n / 2) { sin(-2 * PI * it / n).toFloat() }
    private val rev = IntArray(n).also { r ->
        val bits = Integer.numberOfTrailingZeros(n)
        for (i in 0 until n) r[i] = Integer.reverse(i) ushr (32 - bits)
    }
    /** Cikis: n/2 genlik (0..1 civari olceklenmis). */
    val mag = FloatArray(n / 2)

    fun run(samples: FloatArray, offset: Int) {
        for (i in 0 until n) { val j = rev[i]; re[j] = samples[offset + i] * window[i]; im[j] = 0f }
        var size = 2
        while (size <= n) {
            val half = size / 2; val step = n / size
            var i = 0
            while (i < n) {
                var k = 0
                for (j in i until i + half) {
                    val tr = re[j + half] * cosT[k] - im[j + half] * sinT[k]
                    val ti = re[j + half] * sinT[k] + im[j + half] * cosT[k]
                    re[j + half] = re[j] - tr; im[j + half] = im[j] - ti
                    re[j] += tr; im[j] += ti
                    k += step
                }
                i += size
            }
            size *= 2
        }
        val scale = 4f / n
        for (k in 0 until n / 2) mag[k] = sqrt(re[k] * re[k] + im[k] * im[k]) * scale
    }
}
