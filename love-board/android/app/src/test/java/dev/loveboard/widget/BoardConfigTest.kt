package dev.loveboard.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BoardConfigTest {
    @Test
    fun `parses board id secret and app url from invite fragment`() {
        val config = BoardConfig.fromInvite(
            "https://love.example/app/#/join/us-two?key=rose-petal",
            "  Parvez  ",
        )

        assertEquals("us-two", config?.boardId)
        assertEquals("rose-petal", config?.secret)
        assertEquals("https://love-board.126ahmedparvez.workers.dev", config?.apiBase)
        assertEquals("https://love.example/app/", config?.appUrl)
        assertEquals("Parvez", config?.author)
    }

    @Test
    fun `sanitizes a legacy saved invite url`() {
        assertEquals(
            "https://love.example/app/?theme=pink",
            BoardConfig.cleanAppUrl("https://love.example/app/?theme=pink#/join/us-two?key=rose-petal"),
        )
    }

    @Test
    fun `rejects malformed or non-https remote configuration`() {
        assertNull(BoardConfig.fromInvite("https://love.example/#/join/bad%2Fid?key=rose", "Parvez"))
        assertNull(BoardConfig.fromInvite("http://love.example/#/join/us-two?key=rose", "Parvez"))
        assertNull(BoardConfig.fromInvite("https://love.example/#/join/us-two?key=", "Parvez"))
        assertNull(BoardConfig.fromInvite("https://love.example/#/join/us-two?key=rose", "  "))
    }
}
