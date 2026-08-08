package dev.loveboard.widget

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class DeviceRegistrationClientTest {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() = server.shutdown()

    @Test
    fun `puts firebase installation id and author at installation route`() {
        server.enqueue(MockResponse().setResponseCode(204))

        val result = DeviceRegistrationClient().register(
            config(),
            "install_00000000-0000-0000-0000-000000000001",
            "firebase-installation-id",
        )

        assertEquals(RegistrationResult.Success, result)
        val request = server.takeRequest()
        assertEquals("PUT", request.method)
        assertEquals(
            "/api/boards/us-two/devices/install_00000000-0000-0000-0000-000000000001",
            request.path,
        )
        assertEquals("Bearer rose", request.getHeader("Authorization"))
        assertEquals("application/json; charset=utf-8", request.getHeader("Content-Type"))
        assertEquals("{\"fid\":\"firebase-installation-id\",\"author\":\"Parvez\"}", request.body.readUtf8())
    }

    @Test
    fun `reports rejected registration without throwing`() {
        server.enqueue(MockResponse().setResponseCode(401))

        val result = DeviceRegistrationClient().register(config(), "install_abcdefghijklmnop", "firebase-installation-id")

        assertTrue(result is RegistrationResult.Failed)
        assertEquals("HTTP 401", (result as RegistrationResult.Failed).message)
    }

    @Test
    fun `deletes the installation registration`() {
        server.enqueue(MockResponse().setResponseCode(204))

        val result = DeviceRegistrationClient().unregister(config(), "install_abcdefghijklmnop")

        assertEquals(RegistrationResult.Success, result)
        val request = server.takeRequest()
        assertEquals("DELETE", request.method)
        assertEquals("/api/boards/us-two/devices/install_abcdefghijklmnop", request.path)
        assertEquals("Bearer rose", request.getHeader("Authorization"))
    }

    private fun config() = BoardConfig(
        apiBase = server.url("/").toString().removeSuffix("/"),
        boardId = "us-two",
        secret = "rose",
        appUrl = "https://love.example/",
        author = "Parvez",
    )
}
