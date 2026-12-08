package com.vexkry.lunedroid.media

import kotlin.math.abs

/**
 * Drift-corrected PlaybackClock (LuneWin core/playback_clock.py ile ayni kurallar).
 * P(t) = P0 + r * (t - t0). Yeni PlaybackState geldiginde tahmin ile gozlem arasindaki hata:
 *   < 20 ms dokunma | 20-50 ms yumusak lerp 0.15 | 50-150 ms hizli lerp 0.5 | > 150 ms seek: aninda yeniden sabitle.
 * Boylece kucuk bildirim gecikmeleri sozleri "zipzip" ziplatmaz; gercek atlamalar ise aninda uygulanir.
 */
object PlaybackClock {
    enum class Action { NONE, SOFT, FAST, SEEK }
    data class Fix(val action: Action, val positionMs: Long, val errorMs: Long)

    fun correct(predictedMs: Long, observedMs: Long): Fix {
        val err = observedMs - predictedMs
        val a = abs(err)
        return when {
            a < 20 -> Fix(Action.NONE, predictedMs, err)
            a > 150 -> Fix(Action.SEEK, observedMs, err)
            a < 50 -> Fix(Action.SOFT, predictedMs + (err * 0.15).toLong(), err)
            else -> Fix(Action.FAST, predictedMs + (err * 0.5).toLong(), err)
        }
    }
}
