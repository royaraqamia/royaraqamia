package com.royaraqamia.app.viewer

import org.junit.Assert.assertEquals
import org.junit.Test

class ViewerMediaFormatTest {
    @Test
    fun `clock text is ascii with hours only when needed`() {
        assertEquals("0:00", ViewerMediaFormat.formatClock(0L))
        assertEquals("0:01", ViewerMediaFormat.formatClock(1_900L))
        assertEquals("1:01", ViewerMediaFormat.formatClock(61_000L))
        assertEquals("1:01:01", ViewerMediaFormat.formatClock(3_661_000L))
        assertEquals("0:00", ViewerMediaFormat.formatClock(-5_000L))
    }

    @Test
    fun `speed labels keep quarter steps legible`() {
        assertEquals("0.75x", ViewerMediaFormat.speedLabel(0.75f))
        assertEquals("1x", ViewerMediaFormat.speedLabel(1f))
        assertEquals("1.25x", ViewerMediaFormat.speedLabel(1.25f))
        assertEquals("1.5x", ViewerMediaFormat.speedLabel(1.5f))
        assertEquals("2x", ViewerMediaFormat.speedLabel(2f))
    }

    @Test
    fun `percent is clamped to the slider range`() {
        assertEquals(0, ViewerMediaFormat.percent(-1f))
        assertEquals(55, ViewerMediaFormat.percent(0.555f))
        assertEquals(100, ViewerMediaFormat.percent(2f))
    }

    @Test
    fun `subtitle mime follows the known extension before the provider hint`() {
        assertEquals("text/vtt", ViewerMediaFormat.subtitleMime("movie.vtt", "text/plain"))
        assertEquals("application/x-subrip", ViewerMediaFormat.subtitleMime("movie.srt", null))
        assertEquals("text/x-ssa", ViewerMediaFormat.subtitleMime("movie.ass", "application/octet-stream"))
        assertEquals("text/plain", ViewerMediaFormat.subtitleMime("captions", "text/plain"))
        assertEquals("text/plain", ViewerMediaFormat.subtitleMime("captions.bin", "application/octet-stream"))
    }
}
