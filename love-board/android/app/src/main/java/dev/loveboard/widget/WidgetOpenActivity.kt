package dev.loveboard.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle

class WidgetOpenActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val config = widgetId.takeIf { it != AppWidgetManager.INVALID_APPWIDGET_ID }
            ?.let { BoardPreferences.load(this, it) }
        if (config != null) {
            WidgetRefreshWorker.enqueueExpedited(this, widgetId)
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(config.appUrl)))
        }
        finish()
    }

    companion object {
        fun intent(context: Context, widgetId: Int): Intent =
            Intent(context, WidgetOpenActivity::class.java)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
    }
}
