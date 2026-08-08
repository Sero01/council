package dev.loveboard.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class NotificationDeckTest {
    @Test
    fun `uses every emoji message before repeating`() {
        val store = FakeDeckStore()
        val deck = NotificationDeck(store, Random(7))

        val firstCycle = (1..NotificationDeck.templateCount).map { deck.next("Her") }

        assertEquals(NotificationDeck.templateCount, firstCycle.toSet().size)
        assertTrue(firstCycle.all { "Her" in it || "Love Board" in it || "waiting" in it || "arrived" in it || "changed" in it })
        assertNotEquals(firstCycle.last(), deck.next("Her"))
    }

    @Test
    fun `persists remaining messages across deck instances`() {
        val store = FakeDeckStore()
        val first = NotificationDeck(store, Random(3)).next("Her")

        val rest = (2..NotificationDeck.templateCount).map { NotificationDeck(store, Random(99)).next("Her") }

        assertEquals(NotificationDeck.templateCount, (listOf(first) + rest).toSet().size)
    }

    private class FakeDeckStore : NotificationDeckStore {
        private var state: NotificationDeckState? = null
        override fun load(): NotificationDeckState? = state
        override fun save(state: NotificationDeckState) {
            this.state = state
        }
    }
}
