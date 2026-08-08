package dev.loveboard.widget

import android.content.Context
import kotlin.random.Random

data class NotificationDeckState(val remaining: List<Int>, val last: Int?)

interface NotificationDeckStore {
    fun load(): NotificationDeckState?
    fun save(state: NotificationDeckState)
}

class NotificationDeck(
    private val store: NotificationDeckStore,
    private val random: Random = Random.Default,
) {
    fun next(author: String): String {
        val previous = store.load()
        val remaining = if (previous == null || previous.remaining.isEmpty()) {
            freshDeck(previous?.last)
        } else {
            previous.remaining
        }
        val selected = remaining.first()
        store.save(NotificationDeckState(remaining.drop(1), selected))
        return TEMPLATES[selected].replace("{name}", author.trim().take(40))
    }

    private fun freshDeck(last: Int?): List<Int> {
        val shuffled = TEMPLATES.indices.shuffled(random).toMutableList()
        if (last != null && shuffled.size > 1 && shuffled.first() == last) {
            val replacement = shuffled[1]
            shuffled[1] = shuffled[0]
            shuffled[0] = replacement
        }
        return shuffled
    }

    companion object {
        private val TEMPLATES = listOf(
            "🐾 {name} left you a doodle",
            "🎨 A tiny surprise from {name}",
            "💌 Your Love Board has new love",
            "🐱 Paws up — {name} drew something",
            "✨ A little pixel magic arrived",
            "🌷 Something sweet is waiting",
            "🖍️ {name} added to your canvas",
            "💖 Your shared board just changed",
        )

        val templateCount: Int
            get() = TEMPLATES.size
    }
}

class PreferenceNotificationDeckStore(context: Context, boardId: String) : NotificationDeckStore {
    private val prefs = context.getSharedPreferences("love_board_notifications", Context.MODE_PRIVATE)
    private val remainingKey = "$boardId.remaining"
    private val lastKey = "$boardId.last"

    override fun load(): NotificationDeckState? {
        if (!prefs.contains(remainingKey)) return null
        val remaining = prefs.getString(remainingKey, "").orEmpty()
            .split(',')
            .mapNotNull(String::toIntOrNull)
        val last = prefs.getInt(lastKey, -1).takeIf { it >= 0 }
        return NotificationDeckState(remaining, last)
    }

    override fun save(state: NotificationDeckState) {
        prefs.edit()
            .putString(remainingKey, state.remaining.joinToString(","))
            .putInt(lastKey, state.last ?: -1)
            .apply()
    }
}
