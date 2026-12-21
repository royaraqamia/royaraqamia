package com.royaraqamia.app.viewer

import org.junit.Assert.assertEquals
import org.junit.Test

class ViewerPdfMathTest {
    @Test
    fun `rotation swaps dimensions at right angles and normalizes negatives`() {
        assertEquals(270, ViewerPdfMath.normalizeRotation(-90))
        assertEquals(90, ViewerPdfMath.normalizeRotation(450))
        assertEquals(100 to 200, ViewerPdfMath.rotatedDimensions(100, 200, 0))
        assertEquals(200 to 100, ViewerPdfMath.rotatedDimensions(100, 200, 90))
        assertEquals(100 to 200, ViewerPdfMath.rotatedDimensions(100, 200, 180))
        assertEquals(200 to 100, ViewerPdfMath.rotatedDimensions(100, 200, 270))
    }

    @Test
    fun `rotated aspect follows the page box`() {
        val portrait = PdfPageSize(600f, 800f)
        assertEquals(0.75f, ViewerPdfMath.rotatedAspect(portrait, 0), 0.001f)
        assertEquals(800f / 600f, ViewerPdfMath.rotatedAspect(portrait, 90), 0.001f)
    }

    @Test
    fun `fit page respects the tighter axis and the render cap`() {
        assertEquals(
            400,
            ViewerPdfMath.fitPageWidthPx(
                containerWidthPx = 400,
                containerHeightPx = 800,
                aspect = 0.5f,
                zoom = 1f,
            ),
        )
        assertEquals(
            200,
            ViewerPdfMath.fitPageWidthPx(
                containerWidthPx = 400,
                containerHeightPx = 800,
                aspect = 0.25f,
                zoom = 1f,
            ),
        )
        assertEquals(
            ViewerPdfMath.MAX_RENDER_WIDTH,
            ViewerPdfMath.fitPageWidthPx(4000, 8000, 1f, 2f),
        )
    }
}
