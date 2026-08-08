package dev.loveboard.widget

import android.content.Context
import java.io.File
import java.util.UUID

object BoardPreferences {
    private const val PREFS = "love_board_widgets"
    private const val INSTALLATION_ID = "installation_id"

    fun installationId(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.getString(INSTALLATION_ID, null)?.let { return it }
        val created = newInstallationId()
        prefs.edit().putString(INSTALLATION_ID, created).apply()
        return created
    }

    internal fun newInstallationId(randomUuid: () -> UUID = UUID::randomUUID): String =
        "install_${randomUuid()}"

    fun save(context: Context, widgetId: Int, config: BoardConfig) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(key(widgetId, "api"), config.apiBase)
            .putString(key(widgetId, "board"), config.boardId)
            .putString(key(widgetId, "secret"), config.secret)
            .putString(key(widgetId, "app"), config.appUrl)
            .putString(key(widgetId, "author"), config.author)
            .apply()
    }

    fun load(context: Context, widgetId: Int): BoardConfig? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return BoardConfig(
            apiBase = prefs.getString(key(widgetId, "api"), null) ?: return null,
            boardId = prefs.getString(key(widgetId, "board"), null) ?: return null,
            secret = prefs.getString(key(widgetId, "secret"), null) ?: return null,
            appUrl = BoardConfig.cleanAppUrl(prefs.getString(key(widgetId, "app"), null) ?: return null) ?: return null,
            author = prefs.getString(key(widgetId, "author"), "") ?: "",
        )
    }

    fun etag(context: Context, widgetId: Int): String? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key(widgetId, "etag"), null)

    fun saveEtag(context: Context, widgetId: Int, etag: String?) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply {
            if (etag == null) remove(key(widgetId, "etag")) else putString(key(widgetId, "etag"), etag)
        }.apply()
    }

    fun snapshotFile(context: Context, widgetId: Int): File =
        File(context.filesDir, "love-board-widget-$widgetId.png")

    fun hasBoard(context: Context, boardId: String): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).all.any { (name, value) ->
            name.endsWith(".board") && value == boardId
        }

    fun delete(context: Context, widgetId: Int) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove(key(widgetId, "api"))
            .remove(key(widgetId, "board"))
            .remove(key(widgetId, "secret"))
            .remove(key(widgetId, "app"))
            .remove(key(widgetId, "author"))
            .remove(key(widgetId, "etag"))
            .apply()
        snapshotFile(context, widgetId).delete()
    }

    private fun key(widgetId: Int, suffix: String) = "$widgetId.$suffix"
}
