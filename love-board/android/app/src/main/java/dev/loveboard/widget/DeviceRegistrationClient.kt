package dev.loveboard.widget

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

sealed interface RegistrationResult {
    data object Success : RegistrationResult
    data class Failed(val message: String) : RegistrationResult
}

class DeviceRegistrationClient(
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build(),
) {
    fun register(config: BoardConfig, installationId: String, fid: String): RegistrationResult {
        if (!INSTALLATION_ID.matches(installationId)) return RegistrationResult.Failed("invalid installation id")
        if (fid.isBlank() || fid.length > 256) return RegistrationResult.Failed("invalid Firebase installation id")
        val json = "{\"fid\":\"${escapeJson(fid)}\",\"author\":\"${escapeJson(config.author)}\"}"
        val request = Request.Builder()
            .url(registrationUrl(config, installationId))
            .header("Authorization", "Bearer ${config.secret}")
            .put(json.toRequestBody(JSON))
            .build()

        return runCatching {
            http.newCall(request).execute().use { response ->
                if (response.isSuccessful) RegistrationResult.Success
                else RegistrationResult.Failed("HTTP ${response.code}")
            }
        }.getOrElse { RegistrationResult.Failed(it.message ?: "registration failed") }
    }

    fun unregister(config: BoardConfig, installationId: String): RegistrationResult {
        if (!INSTALLATION_ID.matches(installationId)) return RegistrationResult.Failed("invalid installation id")
        val request = Request.Builder()
            .url(registrationUrl(config, installationId))
            .header("Authorization", "Bearer ${config.secret}")
            .delete()
            .build()
        return runCatching {
            http.newCall(request).execute().use { response ->
                if (response.isSuccessful) RegistrationResult.Success
                else RegistrationResult.Failed("HTTP ${response.code}")
            }
        }.getOrElse { RegistrationResult.Failed(it.message ?: "unregistration failed") }
    }

    private fun registrationUrl(config: BoardConfig, installationId: String): String =
        "${config.apiBase}/api/boards/${config.boardId}/devices/$installationId"

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
        val INSTALLATION_ID = Regex("^[A-Za-z0-9_-]{16,128}$")

        fun escapeJson(value: String): String = buildString(value.length) {
            value.forEach { char ->
                when (char) {
                    '\\' -> append("\\\\")
                    '"' -> append("\\\"")
                    '\b' -> append("\\b")
                    '\u000c' -> append("\\f")
                    '\n' -> append("\\n")
                    '\r' -> append("\\r")
                    '\t' -> append("\\t")
                    else -> if (char.code < 0x20) append("\\u%04x".format(char.code)) else append(char)
                }
            }
        }
    }
}
