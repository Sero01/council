package dev.loveboard.widget

sealed interface PushMessage {
    val boardId: String

    data class Doodle(override val boardId: String, val author: String) : PushMessage
    data class Refresh(override val boardId: String) : PushMessage

    companion object {
        private val boardIdPattern = Regex("^[A-Za-z0-9_-]{1,64}$")

        fun from(data: Map<String, String>): PushMessage? {
            val boardId = data["boardId"]?.takeIf(boardIdPattern::matches) ?: return null
            return when (data["type"]) {
                "refresh" -> Refresh(boardId)
                "doodle" -> {
                    val author = data["author"]?.trim().orEmpty()
                    if (author.isEmpty() || author.length > 40) null else Doodle(boardId, author)
                }
                else -> null
            }
        }
    }
}

object PushBehavior {
    fun shouldNotify(push: PushMessage): Boolean = push is PushMessage.Doodle
}
