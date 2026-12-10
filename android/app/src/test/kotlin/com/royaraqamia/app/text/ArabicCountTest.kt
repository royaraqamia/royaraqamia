package com.royaraqamia.app.text

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The counted noun, held to the site's rule (#2331).
 *
 * `shared/text/arabic-count.ts` is the web half of this pair; the forms are the
 * generated copy objects, so nothing here retypes Arabic.
 */
class ArabicCountTest {
    private val ayah =
        ArabicCountForms(
            one = "{count} آية",
            two = "آيتان",
            few = "{count} آيات",
            many = "{count} آيةً",
            other = "{count} آية",
        )

    @Test
    fun `counts one and two exactly`() {
        assertEquals(ArabicCountForm.One, arabicCountForm(1))
        assertEquals(ArabicCountForm.Two, arabicCountForm(2))
    }

    @Test
    fun `takes the plural for three to ten`() {
        for (count in listOf(3, 5, 7, 10, 103, 110)) {
            assertEquals("count $count", ArabicCountForm.Few, arabicCountForm(count))
        }
    }

    @Test
    fun `takes the singular accusative for eleven to ninety-nine`() {
        for (count in listOf(11, 12, 43, 99, 143)) {
            assertEquals("count $count", ArabicCountForm.Many, arabicCountForm(count))
        }
    }

    @Test
    fun `takes the plain singular for zero and the round hundreds`() {
        for (count in listOf(0, 100, 200, 1000)) {
            assertEquals("count $count", ArabicCountForm.Other, arabicCountForm(count))
        }
    }

    @Test
    fun `reads the last component past a hundred`() {
        assertEquals(ArabicCountForm.Many, arabicCountForm(286))
        assertEquals(ArabicCountForm.Other, arabicCountForm(102))
    }

    @Test
    fun `substitutes the numeral into the form the count takes`() {
        assertEquals("286 آيةً", arabicCount(286, ayah))
        assertEquals("43 آيةً", arabicCount(43, ayah))
        assertEquals("7 آيات", arabicCount(7, ayah))
        assertEquals("1 آية", arabicCount(1, ayah))
        assertEquals("1,234 آيةً", arabicCount(1234, ayah))
    }

    @Test
    fun `prints the dual as a word, with no numeral`() {
        val parts = arabicCountText(2, ayah)
        assertEquals("آيتان", parts.before)
        assertNull(parts.numeral)
        assertEquals("", parts.after)
    }

    @Test
    fun `splits the numeral out so the caller can draw it`() {
        val parts = arabicCountText(286, ayah)
        assertEquals("", parts.before)
        assertEquals("286", parts.numeral)
        assertEquals(" آيةً", parts.after)
    }
}
