package dev.loveboard.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import com.google.firebase.installations.FirebaseInstallations
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.Executors

object DeviceRegistrar {
    private val executor = Executors.newSingleThreadExecutor()

    fun register(context: Context, config: BoardConfig) {
        if (config.author.isBlank()) return
        FirebaseMessaging.getInstance().register().addOnSuccessListener {
            FirebaseInstallations.getInstance().id.addOnSuccessListener { fid ->
                registerFid(context, fid, listOf(config))
            }
        }
    }

    fun refreshFid(context: Context, fid: String) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, LoveBoardWidget::class.java))
        val configs = ids.map { BoardPreferences.load(context, it) }.filterNotNull()
        registerFid(context, fid, configs)
    }

    fun unregister(context: Context, config: BoardConfig) {
        val appContext = context.applicationContext
        val installationId = BoardPreferences.installationId(appContext)
        executor.execute {
            DeviceRegistrationClient().unregister(config, installationId)
        }
    }

    private fun registerFid(context: Context, fid: String, configs: List<BoardConfig>) {
        val appContext = context.applicationContext
        val installationId = BoardPreferences.installationId(appContext)
        configs.distinctBy { it.boardId }.forEach { config ->
            executor.execute {
                DeviceRegistrationClient().register(config, installationId, fid)
            }
        }
    }
}
