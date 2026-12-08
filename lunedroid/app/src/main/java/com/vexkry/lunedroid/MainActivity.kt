package com.vexkry.lunedroid

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Display
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.vexkry.lunedroid.audio.AudioCaptureService
import com.vexkry.lunedroid.overlay.OverlayService
import com.vexkry.lunedroid.ui.LuneRoot
import com.vexkry.lunedroid.ui.Perms
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val app get() = application as LuneApp
    private val main = Handler(Looper.getMainLooper())
    private var perms by mutableStateOf<Perms?>(null)

    private val micLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        refreshPerms(); if (ok) app.audio.tryVisualizer()
    }
    private val notifLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { refreshPerms() }
    private val projectionLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val data = r.data
        if (r.resultCode == RESULT_OK && data != null) AudioCaptureService.start(this, r.resultCode, data)
        main.postDelayed({ refreshPerms() }, 700)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        WindowCompat.getInsetsController(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        preferHighestRefreshRate()
        refreshPerms()
        lifecycleScope.launch {
            app.settings.state.collect { s ->
                if (s.keepScreenOn) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
        setContent { perms?.let { LuneRoot(app, it) } }
    }

    override fun onResume() {
        super.onResume()
        refreshPerms()
        app.media.refresh()
        if (!AudioCaptureService.running) app.audio.tryVisualizer()
    }

    /** 120/144 Hz ekranlarda ayni cozunurlukteki en yuksek yenileme hizli modu iste. */
    private fun preferHighestRefreshRate() {
        val d: Display = (if (Build.VERSION.SDK_INT >= 30) display else @Suppress("DEPRECATION") windowManager.defaultDisplay) ?: return
        val cur = d.mode
        val best = d.supportedModes.filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }.maxByOrNull { it.refreshRate } ?: return
        window.attributes = window.attributes.apply { preferredDisplayModeId = best.modeId }
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private fun refreshPerms() {
        perms = Perms(
            notifAccess = app.media.hasAccess(),
            postNotif = Build.VERSION.SDK_INT < 33 || granted(Manifest.permission.POST_NOTIFICATIONS),
            mic = granted(Manifest.permission.RECORD_AUDIO),
            overlay = Settings.canDrawOverlays(this),
            openNotifAccess = { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) },
            askPostNotif = { if (Build.VERSION.SDK_INT >= 33) notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) },
            askMic = { micLauncher.launch(Manifest.permission.RECORD_AUDIO) },
            startCapture = {
                if (!granted(Manifest.permission.RECORD_AUDIO)) micLauncher.launch(Manifest.permission.RECORD_AUDIO)
                else projectionLauncher.launch(getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent())
            },
            stopCapture = { AudioCaptureService.stop(this); main.postDelayed({ refreshPerms() }, 500) },
            openOverlay = { startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))) },
            toggleOverlay = {
                if (!Settings.canDrawOverlays(this)) startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                else if (OverlayService.running) OverlayService.stop(this) else OverlayService.start(this)
                main.postDelayed({ refreshPerms() }, 400)
            },
            overlayRunning = OverlayService.running,
            captureRunning = AudioCaptureService.running,
        )
    }
}
