package dev.loveboard.widget

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class LoveBoardMessagingService : FirebaseMessagingService() {
    override fun onRegistered(installationId: String) {
        DeviceRegistrar.refreshFid(this, installationId)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val push = PushMessage.from(message.data) ?: return
        val manager = AppWidgetManager.getInstance(this)
        val widgetIds = manager
            .getAppWidgetIds(ComponentName(this, LoveBoardWidget::class.java))
            .filter { BoardPreferences.load(this, it)?.boardId == push.boardId }
        if (widgetIds.isEmpty()) return

        widgetIds.forEach { WidgetRefreshWorker.enqueueExpedited(this, it) }
        if (PushBehavior.shouldNotify(push)) {
            showNotification(push as PushMessage.Doodle, widgetIds.first())
        }
    }

    private fun showNotification(push: PushMessage.Doodle, widgetId: Int) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val notificationManager = getSystemService(NotificationManager::class.java)
        notificationManager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, getString(R.string.notification_channel_name), NotificationManager.IMPORTANCE_DEFAULT),
        )
        val body = NotificationDeck(PreferenceNotificationDeckStore(this, push.boardId)).next(push.author)
        val open = PendingIntent.getActivity(
            this,
            push.boardId.hashCode(),
            WidgetOpenActivity.intent(this, widgetId),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(body)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .build()
        NotificationManagerCompat.from(this).notify(push.boardId.hashCode() and Int.MAX_VALUE, notification)
    }

    private companion object {
        const val CHANNEL_ID = "love_board_doodles"
    }
}
