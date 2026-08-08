package dev.loveboard.widget

import android.content.Context
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

class WidgetRefreshWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val widgetId = inputData.getInt(KEY_WIDGET_ID, -1)
        if (widgetId < 0) return Result.failure()
        val config = BoardPreferences.load(applicationContext, widgetId) ?: return Result.failure()
        val result = SnapshotClient().fetch(
            config,
            BoardPreferences.etag(applicationContext, widgetId),
            BoardPreferences.snapshotFile(applicationContext, widgetId),
        )
        return when (result) {
            is SnapshotResult.Updated -> {
                BoardPreferences.saveEtag(applicationContext, widgetId, result.etag)
                LoveBoardWidget.render(applicationContext, widgetId)
                Result.success()
            }
            SnapshotResult.NotModified -> {
                LoveBoardWidget.render(applicationContext, widgetId)
                Result.success()
            }
            is SnapshotResult.Failed -> {
                LoveBoardWidget.render(applicationContext, widgetId)
                Result.retry()
            }
        }
    }

    companion object {
        private const val KEY_WIDGET_ID = "widget_id"

        fun immediateName(widgetId: Int) = "love-board-widget-$widgetId-now"
        fun periodicName(widgetId: Int) = "love-board-widget-$widgetId-periodic"

        fun enqueue(context: Context, widgetId: Int) {
            enqueue(context, widgetId, expedited = false)
        }

        fun enqueueExpedited(context: Context, widgetId: Int) {
            enqueue(context, widgetId, expedited = true)
        }

        private fun enqueue(context: Context, widgetId: Int, expedited: Boolean) {
            val builder = OneTimeWorkRequestBuilder<WidgetRefreshWorker>()
                .setInputData(data(widgetId))
                .setConstraints(networkConstraints())
            if (expedited) {
                builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            }
            WorkManager.getInstance(context).enqueueUniqueWork(
                immediateName(widgetId),
                ExistingWorkPolicy.REPLACE,
                builder.build(),
            )
        }

        fun schedule(context: Context, widgetId: Int) {
            val request = PeriodicWorkRequestBuilder<WidgetRefreshWorker>(15, TimeUnit.MINUTES)
                .setInputData(data(widgetId))
                .setConstraints(networkConstraints())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                periodicName(widgetId),
                ExistingPeriodicWorkPolicy.UPDATE,
                request,
            )
        }

        private fun data(widgetId: Int) = Data.Builder().putInt(KEY_WIDGET_ID, widgetId).build()
        private fun networkConstraints() = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    }
}
