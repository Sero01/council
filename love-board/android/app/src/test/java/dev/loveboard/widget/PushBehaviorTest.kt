package dev.loveboard.widget

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PushBehaviorTest {
    @Test
    fun `silent refresh never creates a notification`() {
        assertFalse(PushBehavior.shouldNotify(PushMessage.Refresh("us-two")))
    }

    @Test
    fun `doodle push creates a notification`() {
        assertTrue(PushBehavior.shouldNotify(PushMessage.Doodle("us-two", "Aru")))
    }
}
