package dev.loveboard.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.view.View
import android.widget.RemoteViews
import androidx.work.WorkManager

class LoveBoardWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        appWidgetIds.forEach { widgetId ->
            render(context, widgetId)
            WidgetRefreshWorker.schedule(context, widgetId)
            WidgetRefreshWorker.enqueue(context, widgetId)
        }
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        appWidgetIds.forEach { widgetId ->
            val config = BoardPreferences.load(context, widgetId)
            BoardPreferences.delete(context, widgetId)
            if (config != null && !BoardPreferences.hasBoard(context, config.boardId)) {
                DeviceRegistrar.unregister(context, config)
            }
            WorkManager.getInstance(context).cancelUniqueWork(WidgetRefreshWorker.immediateName(widgetId))
            WorkManager.getInstance(context).cancelUniqueWork(WidgetRefreshWorker.periodicName(widgetId))
        }
    }

    companion object {
        fun render(context: Context, widgetId: Int) {
            val manager = AppWidgetManager.getInstance(context)
            val views = RemoteViews(context.packageName, R.layout.widget)
            val config = BoardPreferences.load(context, widgetId)
            val file = BoardPreferences.snapshotFile(context, widgetId)
            val bitmap = if (file.isFile) BitmapFactory.decodeFile(file.absolutePath) else null

            if (bitmap != null) {
                views.setImageViewBitmap(R.id.widget_image, bitmap)
                views.setViewVisibility(R.id.widget_image, View.VISIBLE)
                views.setViewVisibility(R.id.widget_empty, View.GONE)
            } else {
                views.setViewVisibility(R.id.widget_image, View.GONE)
                views.setViewVisibility(R.id.widget_empty, View.VISIBLE)
            }

            if (config != null) {
                val open = WidgetOpenActivity.intent(context, widgetId)
                val pending = PendingIntent.getActivity(
                    context,
                    widgetId,
                    open,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                views.setOnClickPendingIntent(R.id.widget_root, pending)
            }
            manager.updateAppWidget(widgetId, views)
        }
    }
}
