package dev.loveboard.widget

import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

data class BoardConfig(
    val apiBase: String,
    val boardId: String,
    val secret: String,
    val appUrl: String,
    val author: String,
) {
    val snapshotUrl: String
        get() = "$apiBase/api/boards/$boardId/snapshot"

    val inviteUrl: String
        get() = "${appUrl.removeSuffix("/")}/#/join/$boardId?key=${java.net.URLEncoder.encode(secret, StandardCharsets.UTF_8)}"

    companion object {
        private val boardIdPattern = Regex("^[A-Za-z0-9_-]{1,64}$")

        fun fromInvite(inviteUrl: String, apiUrl: String, author: String): BoardConfig? {
            val invite = runCatching { URI(inviteUrl.trim()) }.getOrNull() ?: return null
            val api = runCatching { URI(apiUrl.trim()) }.getOrNull() ?: return null
            if (!isAllowed(invite) || !isAllowed(api)) return null

            val normalizedAuthor = author.trim()
            if (normalizedAuthor.isEmpty() || normalizedAuthor.length > 40) return null

            val fragment = invite.rawFragment ?: return null
            val match = Regex("^/join/([^?]+)\\?(.*)$").matchEntire(fragment) ?: return null
            val boardId = match.groupValues[1]
            if (!boardIdPattern.matches(boardId)) return null
            val secret = match.groupValues[2].split('&').firstNotNullOfOrNull { field ->
                val pair = field.split('=', limit = 2)
                if (pair[0] == "key" && pair.size == 2) URLDecoder.decode(pair[1], StandardCharsets.UTF_8) else null
            }?.trim() ?: return null
            if (secret.isEmpty() || secret.length > 256) return null

            return BoardConfig(
                apiBase = apiUrl.trim().removeSuffix("/"),
                boardId = boardId,
                secret = secret,
                appUrl = cleanAppUrl(inviteUrl) ?: return null,
                author = normalizedAuthor,
            )
        }

        fun cleanAppUrl(value: String): String? {
            val clean = value.trim().substringBefore('#')
            val uri = runCatching { URI(clean) }.getOrNull() ?: return null
            return clean.takeIf { isAllowed(uri) }
        }

        private fun isAllowed(uri: URI): Boolean =
            uri.scheme == "https" || (uri.scheme == "http" && (uri.host == "localhost" || uri.host == "127.0.0.1"))
    }
}
