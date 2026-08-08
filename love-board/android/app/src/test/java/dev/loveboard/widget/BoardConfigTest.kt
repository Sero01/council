package dev.loveboard.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BoardConfigTest {
    @Test
    fun `parses board id secret and app url from invite fragment`() {
        val config = BoardConfig.fromInvite(
            "https://love.example/#/join/us-two?key=rose-petal",
            "https://api.example/",
        )

        assertEquals("us-two", config?.boardId)
        assertEquals("rose-petal", config?.secret)
        assertEquals("https://api.example", config?.apiBase)
        assertEquals("https://love.example/#/join/us-two?key=rose-petal", config?.appUrl)
    }

    @Test
    fun `rejects malformed or non-https remote configuration`() {
        assertNull(BoardConfig.fromInvite("https://love.example/#/join/bad%2Fid?key=rose", "https://api.example"))
        assertNull(BoardConfig.fromInvite("http://love.example/#/join/us-two?key=rose", "https://api.example"))
        assertNull(BoardConfig.fromInvite("https://love.example/#/join/us-two?key=", "https://api.example"))
    }
}
