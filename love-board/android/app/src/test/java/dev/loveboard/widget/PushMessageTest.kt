package dev.loveboard.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PushMessageTest {
    @Test
    fun `accepts a valid doodle push`() {
        assertEquals(
            PushMessage("us-two", "Her"),
            PushMessage.from(mapOf("type" to "doodle", "boardId" to "us-two", "author" to "  Her  ")),
        )
    }

    @Test
    fun `rejects other types unsafe boards and invalid authors`() {
        assertNull(PushMessage.from(mapOf("type" to "presence", "boardId" to "us-two", "author" to "Her")))
        assertNull(PushMessage.from(mapOf("type" to "doodle", "boardId" to "bad/id", "author" to "Her")))
        assertNull(PushMessage.from(mapOf("type" to "doodle", "boardId" to "us-two", "author" to "")))
        assertNull(PushMessage.from(mapOf("type" to "doodle", "boardId" to "us-two", "author" to "x".repeat(41))))
    }
}
