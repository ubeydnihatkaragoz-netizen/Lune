package com.vexkry.lunedroid.overlay

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import com.vexkry.lunedroid.LuneApp
import com.vexkry.lunedroid.MainActivity
import com.vexkry.lunedroid.R

/** SYSTEM_ALERT_WINDOW ile diger uygulamalarin ustunde yuzen, surüklenebilir karaoke soz kapsulu. */
class OverlayService : Service() {
    companion object {
        private const val NOTIF_ID = 42
        private const val ACTION_STOP = "lune.overlay.STOP"
        @Volatile var running = false; private set
        fun start(c: Context) { c.startForegroundService(Intent(c, OverlayService::class.java)) }
        fun stop(c: Context) { c.startService(Intent(c, OverlayService::class.java).setAction(ACTION_STOP)) }
    }

    private var view: CapsuleView? = null
    private lateinit var wm: WindowManager

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { shutdown(); return START_NOT_STICKY }
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(NOTIF_ID, notification())
        if (!Settings.canDrawOverlays(this)) { shutdown(); return START_NOT_STICKY }
        if (view == null) attach()
        running = true
        return START_STICKY
    }

    private fun attach() {
        wm = getSystemService(WindowManager::class.java)
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP or Gravity.START; y = (resources.displayMetrics.density * 72).toInt() }
        val v = CapsuleView(this, LuneApp.instance, onMove = { dy -> lp.y = (lp.y + dy).coerceAtLeast(0); runCatching { wm.updateViewLayout(view, lp) } },
            onOpen = { startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) },
            onClose = { shutdown() })
        view = v
        wm.addView(v, lp)
    }

    private fun shutdown() {
        view?.let { runCatching { wm.removeView(it) } }
        view = null; running = false
        stopForeground(STOP_FOREGROUND_REMOVE); stopSelf()
    }

    override fun onDestroy() { view?.let { runCatching { wm.removeView(it) } }; view = null; running = false; super.onDestroy() }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 2, Intent(this, OverlayService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, LuneApp.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_lune)
            .setContentTitle("LuneDroid söz kapsülü")
            .setContentText("Kapsülü sürükleyerek taşı · uzun bas: kapat · çift dokun: uygulamayı aç")
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Kapat", stop).build())
            .setOngoing(true)
            .build()
    }
}
