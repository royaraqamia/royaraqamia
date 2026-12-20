package com.royaraqamia.app.quran

/**
 * The reading line and the scroll that lands on it.
 *
 * Both numbers are in the scrollable Column's own content coordinates: the
 * `cardTops` are what `positionInParent()` reports for the Ayah cards, and
 * `scroll` is that Column's scroll value. Measuring a card against a nested
 * child container instead dropped the header, basmala and session gap from
 * every top, so the saved Ayah sat below the real line and a Bookmark landed
 * around the middle of the screen.
 */
internal const val QURAN_READING_LINE_FRACTION = 0.15f

/**
 * The Ayah crossing the reading line — the one with the greatest top at or
 * above `scroll + 15% of the viewport` — falling back to the first Ayah before
 * any card has been laid out.
 */
internal fun quranCurrentAyah(
    cardTops: Map<Int, Float>,
    scroll: Float,
    viewportHeight: Float,
): Int {
    if (cardTops.isEmpty()) return 1
    val line = scroll + viewportHeight * QURAN_READING_LINE_FRACTION
    return cardTops.filter { it.value <= line }.maxByOrNull { it.value }?.key ?: 1
}

/** The scroll offset that puts an Ayah's top on the reading line, clamped at the top. */
internal fun quranRestoreScroll(top: Float, viewportHeight: Float): Int =
    (top - viewportHeight * QURAN_READING_LINE_FRACTION).toInt().coerceAtLeast(0)
