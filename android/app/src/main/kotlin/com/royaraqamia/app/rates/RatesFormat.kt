package com.royaraqamia.app.rates

import com.royaraqamia.app.plans.PlanDates
import com.royaraqamia.app.shared.CurrencySymbols
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale

/**
 * A converted figure and a quote day, as the site writes them (#658).
 *
 * `frontend/ui/rates/rate-format.tsx` formats the figure with
 * `Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 0 })`, which is
 * `en-US` grouping in ASCII digits — the same shape [com.royaraqamia.app.spendtrack.SpendtrackMoney]
 * already writes for an amount, so a member reads `13,800` on both clients rather
 * than Arabic-Indic numerals in a figure the site draws as ASCII (ADR-0054).
 *
 * The day printed beside "آخر تحديث" used to be a Hijri—Gregorian pair. A member
 * who chose one calendar reads one day now: [PlanDates] formats the stored
 * `YYYY-MM-DD` in the chosen calendar, with the same Arabic month names and ASCII
 * digits, so the board cannot show two answers to one choice.
 */
object RatesFormat {
    /** Old lira per new lira, the site's `OLD_SYP_PER_NEW_SYP`. */
    const val OLD_SYP_PER_NEW_SYP = 100.0

    private val grouping = DecimalFormat("#,##0", DecimalFormatSymbols(Locale.US))

    private val dayOnly = Regex("""^\d{4}-\d{2}-\d{2}$""")

    /** A rate or a converted amount, as a grouped figure with no decimals. */
    fun value(number: Double): String = grouping.format(number)

    /** The currency a result is labelled with: SYP is the new lira, by the caller. */
    fun symbol(code: String): String =
        CurrencySymbols.byCode[code]?.symbol ?: CurrencySymbols.byCode.getValue(CurrencySymbols.DEFAULT).symbol

    /** The board's quote day in the member's chosen calendar, or the raw value. */
    fun day(day: String): String = PlanDates.labelDay(day)

    /** Whether a stored date is a calendar day rather than an instant. */
    fun isDayOnly(value: String): Boolean = dayOnly.matches(value)
}
