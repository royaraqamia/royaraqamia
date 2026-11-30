package com.royaraqamia.app.news

import com.royaraqamia.app.plans.PlanDates
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale

/**
 * A digest day as the page's archive strip writes it (#926).
 *
 * The site reads the stored `YYYY-MM-DD` as a plain date and prints the day and
 * month in the member's chosen calendar, with Latin digits. [PlanDates] owns that
 * calendar and the ASCII restriction (ADR-0054), so the strip cannot fall back to
 * a Gregorian day when the account reads Hijri — or the other way round.
 */
object NewsFormat {
    /** The site's `formatCount`: en-US grouping in ASCII digits. */
    private val grouping = DecimalFormat("#,##0", DecimalFormatSymbols(Locale.US))

    /** `2026-11-08` as `8 نوفمبر` or `28 جمادى الأولى`, by the choice. */
    fun archiveDay(day: String): String = PlanDates.labelMonthDay(day)

    /** A card count, as the page's `formatCount` writes it. */
    fun count(value: Long): String = grouping.format(value)
}
