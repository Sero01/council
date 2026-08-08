package dev.loveboard.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.UUID

class BoardPreferencesTest {
    @Test
    fun `creates a route safe installation id`() {
        val id = BoardPreferences.newInstallationId { UUID(0, 1) }

        assertEquals("install_00000000-0000-0000-0000-000000000001", id)
        assertTrue(id.matches(Regex("^[A-Za-z0-9_-]{16,128}$")))
    }
}
