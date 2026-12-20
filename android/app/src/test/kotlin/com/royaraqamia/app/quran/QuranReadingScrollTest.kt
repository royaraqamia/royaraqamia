package com.royaraqamia.app.quran

import org.junit.Assert.assertEquals
import org.junit.Test

/** The reading line and a Bookmark's landing offset, in content coordinates. */
class QuranReadingScrollTest {
    private val viewport = 852f

    @Test
    fun `the reading line picks the card whose top just crossed it`() {
        val tops = mapOf(1 to 222f, 2 to 400f, 3 to 650f)

        val crossing = 1f
        assertEquals(
            1,
            quranCurrentAyah(
                tops,
                scroll = 222f - viewport * 0.15f + crossing,
                viewportHeight = viewport,
            ),
        )
        assertEquals(
            2,
            quranCurrentAyah(
                tops,
                scroll = 400f - viewport * 0.15f + crossing,
                viewportHeight = viewport,
            ),
        )
        assertEquals(
            3,
            quranCurrentAyah(
                tops,
                scroll = 650f - viewport * 0.15f + crossing,
                viewportHeight = viewport,
            ),
        )
    }

    @Test
    fun `an empty layout defaults to the first Ayah`() {
        assertEquals(1, quranCurrentAyah(emptyMap(), scroll = 0f, viewportHeight = viewport))
    }

    @Test
    fun `restoring puts the Ayah top on the reading line and clamps at the top`() {
        assertEquals((400f - viewport * 0.15f).toInt(), quranRestoreScroll(400f, viewport))
        assertEquals(0, quranRestoreScroll(10f, viewport))
    }
}
