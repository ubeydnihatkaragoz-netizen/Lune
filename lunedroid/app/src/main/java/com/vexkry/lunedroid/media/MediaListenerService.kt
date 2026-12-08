package com.vexkry.lunedroid.media

import android.service.notification.NotificationListenerService
import com.vexkry.lunedroid.LuneApp

/**
 * Bildirim erisimi verildiginde sistem bu servise baglanir. Tek amaci: MediaSessionManager.getActiveSessions()
 * cagrisina yetki saglamak (bildirim icerigi okunmaz/saklanmaz).
 */
class MediaListenerService : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        LuneApp.instance.media.refresh()
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        LuneApp.instance.media.refresh()
    }
}
