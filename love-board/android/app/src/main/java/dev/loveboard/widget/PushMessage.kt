package dev.loveboard.widget

data class PushMessage(val boardId: String, val author: String) {
    companion object {
        private val boardIdPattern = Regex("^[A-Za-z0-9_-]{1,64}$")

        fun from(data: Map<String, String>): PushMessage? {
            if (data["type"] != "doodle") return null
            val boardId = data["boardId"]?.takeIf(boardIdPattern::matches) ?: return null
            val author = data["author"]?.trim().orEmpty()
            if (author.isEmpty() || author.length > 40) return null
            return PushMessage(boardId, author)
        }
    }
}
