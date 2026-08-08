package dev.loveboard.widget

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

class SnapshotClientTest {
    private lateinit var server: MockWebServer
    private lateinit var cacheFile: File

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        cacheFile = kotlin.io.path.createTempDirectory("love-board-test").resolve("snapshot.png").toFile()
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheFile.parentFile?.deleteRecursively()
    }

    @Test
    fun `downloads authenticated png and returns its etag`() {
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47)
        server.enqueue(MockResponse().setResponseCode(200).addHeader("Content-Type", "image/png").addHeader("ETag", "v2").setBody(okio.Buffer().write(png)))

        val result = client().fetch(config(), null, cacheFile)
        assertTrue(result is SnapshotResult.Updated)
        assertEquals("v2", (result as SnapshotResult.Updated).etag)
        assertArrayEquals(png, cacheFile.readBytes())
        assertEquals("Bearer rose", server.takeRequest().getHeader("Authorization"))
    }

    @Test
    fun `sends previous etag and handles not modified`() {
        server.enqueue(MockResponse().setResponseCode(304).addHeader("ETag", "v1"))
        val result = client().fetch(config(), "v1", cacheFile)
        assertTrue(result is SnapshotResult.NotModified)
        assertEquals("v1", server.takeRequest().getHeader("If-None-Match"))
    }

    @Test
    fun `rejects a successful non-png response`() {
        server.enqueue(MockResponse().setResponseCode(200).addHeader("Content-Type", "text/html").setBody("nope"))
        val result = client().fetch(config(), null, cacheFile)
        assertTrue(result is SnapshotResult.Failed)
    }

    @Test
    fun `rejects an oversized snapshot without replacing the cache`() {
        cacheFile.writeText("old")
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "image/png")
                .setBody(okio.Buffer().write(ByteArray(2_000_001))),
        )
        val result = client().fetch(config(), null, cacheFile)
        assertTrue(result is SnapshotResult.Failed)
        assertEquals("old", cacheFile.readText())
    }

    private fun client() = SnapshotClient()
    private fun config() = BoardConfig(server.url("/").toString().removeSuffix("/"), "us-two", "rose", "https://love.example/#/join/us-two?key=rose")
}
