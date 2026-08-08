package dev.loveboard.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView

class WidgetConfigActivity : Activity() {
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)
        setContentView(R.layout.activity_widget_config)

        widgetId = intent?.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }

        val invite = findViewById<EditText>(R.id.invite_url)
        val api = findViewById<EditText>(R.id.api_url)
        val author = findViewById<EditText>(R.id.author_name)
        val error = findViewById<TextView>(R.id.config_error)
        val existing = BoardPreferences.load(this, widgetId)
        if (existing != null) {
            invite.setText(existing.inviteUrl)
            api.setText(existing.apiBase)
            author.setText(existing.author)
        }

        findViewById<Button>(R.id.save_widget).setOnClickListener {
            val config = BoardConfig.fromInvite(
                invite.text.toString(),
                api.text.toString(),
                author.text.toString(),
            )
            if (config == null) {
                error.setText(R.string.invalid_configuration)
                return@setOnClickListener
            }
            BoardPreferences.save(this, widgetId, config)
            LoveBoardWidget.render(this, widgetId)
            WidgetRefreshWorker.schedule(this, widgetId)
            WidgetRefreshWorker.enqueue(this, widgetId)
            setResult(
                RESULT_OK,
                Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId),
            )
            finish()
        }
    }
}
