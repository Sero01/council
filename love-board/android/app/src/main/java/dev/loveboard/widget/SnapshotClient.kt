package dev.loveboard.widget

import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.TimeUnit

sealed interface SnapshotResult {
    data class Updated(val file: File, val etag: String?) : SnapshotResult
    data object NotModified : SnapshotResult
    data class Failed(val message: String) : SnapshotResult
}

class SnapshotClient(
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build(),
) {
    fun fetch(config: BoardConfig, previousEtag: String?, cacheFile: File): SnapshotResult {
        val request = Request.Builder()
            .url(config.snapshotUrl)
            .header("Authorization", "Bearer ${config.secret}")
            .apply { if (previousEtag != null) header("If-None-Match", previousEtag) }
            .build()

        return try {
            http.newCall(request).execute().use { response ->
                if (response.code == 304) return SnapshotResult.NotModified
                if (!response.isSuccessful) return SnapshotResult.Failed("HTTP ${response.code}")
                if (response.header("Content-Type")?.substringBefore(';') != "image/png") {
                    return SnapshotResult.Failed("snapshot was not a PNG")
                }
                val body = response.body
                if (body.contentLength() > MAX_BYTES) return SnapshotResult.Failed("snapshot was too large")

                cacheFile.parentFile?.mkdirs()
                val temporary = File(cacheFile.parentFile, "${cacheFile.name}.tmp")
                body.byteStream().use { input ->
                    temporary.outputStream().use { output ->
                        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                        var total = 0
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            if (total > MAX_BYTES) throw SnapshotTooLarge()
                            output.write(buffer, 0, count)
                        }
                    }
                }
                replaceAtomically(temporary, cacheFile)
                SnapshotResult.Updated(cacheFile, response.header("ETag"))
            }
        } catch (error: Exception) {
            SnapshotResult.Failed(error.message ?: "snapshot refresh failed")
        }
    }

    private fun replaceAtomically(source: File, target: File) {
        try {
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: IOException) {
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    private class SnapshotTooLarge : IOException("snapshot was too large")

    private companion object {
        const val MAX_BYTES = 2_000_000
    }
}
