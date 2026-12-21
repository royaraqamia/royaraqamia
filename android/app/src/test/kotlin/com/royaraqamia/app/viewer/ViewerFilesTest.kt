package com.royaraqamia.app.viewer

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerFilesTest {
    @Test
    fun `env masking hides only non-empty values`() {
        val input =
            """
            # comment
            API_KEY=secret
            EMPTY=
            PADDED = value with = signs
            NO_EQUALS
            """
                .trimIndent()
        val masked = ViewerFiles.maskEnv(input)
        assertEquals(
            """
            # comment
            API_KEY= ••••••
            EMPTY=
            PADDED = ••••••
            NO_EQUALS
            """
                .trimIndent(),
            masked,
        )
        assertFalse(masked.contains("secret"))
        assertFalse(masked.contains("value with"))
    }

    @Test
    fun `editing is allowed only for small complete env files`() {
        val small =
            ViewerFile(
                uri = "content://p/.env",
                displayName = ".env",
                mimeType = "text/plain",
                sizeBytes = 10,
                lastModified = null,
                kind = ViewerKind.ENV,
                text = "A=1",
            )
        assertTrue(ViewerFiles.editableEnvBytes(small))
        assertFalse(ViewerFiles.editableEnvBytes(small.copy(kind = ViewerKind.TEXT)))
        assertFalse(ViewerFiles.editableEnvBytes(small.copy(truncated = true)))
        assertFalse(ViewerFiles.editableEnvBytes(small.copy(text = null)))
        assertFalse(
            ViewerFiles.editableEnvBytes(
                small.copy(text = "x".repeat(ViewerFiles.EDIT_MAX_BYTES + 1))
            )
        )
    }

    @Test
    fun `language defaults follow arabic and english and otherwise arabic`() {
        assertEquals(
            ResolvedViewerLanguage.ARABIC,
            ViewerLocale.resolve(ViewerLanguage.SYSTEM, Locale.forLanguageTag("ar-EG")),
        )
        assertEquals(
            ResolvedViewerLanguage.ENGLISH,
            ViewerLocale.resolve(ViewerLanguage.SYSTEM, Locale.forLanguageTag("en-GB")),
        )
        assertEquals(
            ResolvedViewerLanguage.ARABIC,
            ViewerLocale.resolve(ViewerLanguage.SYSTEM, Locale.FRENCH),
        )
        assertEquals(
            ResolvedViewerLanguage.ENGLISH,
            ViewerLocale.resolve(ViewerLanguage.ENGLISH, Locale.forLanguageTag("ar-EG")),
        )
        assertEquals(
            ResolvedViewerLanguage.ARABIC,
            ViewerLocale.resolve(ViewerLanguage.ARABIC, Locale.US),
        )
    }

    @Test
    fun `formatted dates keep ascii digits in both viewer languages`() {
        val instant = 1_790_000_000_000L
        for (language in ResolvedViewerLanguage.entries) {
            val digits = ViewerLocale.formatDate(instant, language).filter { it.isDigit() }
            assertTrue(digits.isNotEmpty())
            assertTrue(digits.all { it in '0'..'9' })
        }
    }

    @Test
    fun `byte size parts use ascii digits in both viewer languages`() {
        for (language in ResolvedViewerLanguage.entries) {
            val (number, unit) = ViewerLocale.byteParts(1_500_000, language)
            assertEquals(ViewerLocale.SizeUnit.MB, unit)
            assertTrue("number was $number", number.all { it in "0123456789.," })
        }
        val (whole, unit) = ViewerLocale.byteParts(512, ResolvedViewerLanguage.ARABIC)
        assertEquals("512", whole)
        assertEquals(ViewerLocale.SizeUnit.BYTE, unit)
    }
}
