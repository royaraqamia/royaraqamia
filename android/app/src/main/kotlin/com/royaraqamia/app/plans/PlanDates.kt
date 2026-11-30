package com.royaraqamia.app.plans

import com.royaraqamia.app.contracts.generated.MeResponseDateCalendar
import com.royaraqamia.app.shared.DateCalendarState
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.chrono.HijrahChronology
import java.time.chrono.HijrahDate
import java.time.format.DateTimeFormatter
import java.time.format.DecimalStyle
import java.util.Locale

/**
 * A date as the member reads it (ADR-0098).
 *
 * The site formats with `Intl.DateTimeFormat('ar-SA', { calendar:
 * 'islamic-umalqura', numberingSystem: 'latn', month: 'long' })` and, for a
 * member who chose the other calendar, the same call with `calendar: 'gregory'`.
 * Android's [HijrahDate] is the same Umm al-Qura calendar and
 * [DecimalStyle.STANDARD] is the same ASCII restriction;
 * `shared/fixtures/parity/hijri-dates.json` pins what both produce for Hijri, so
 * a month-name or calendar difference fails a test on whichever side moved
 * instead of reaching a device.
 *
 * Every surface asks this object rather than owning a formatter: it is the one
 * place that reads [DateCalendarState], so the choice cannot be applied to one
 * card and forgotten on another.
 */
object PlanDates {
    private val arabic = Locale.forLanguageTag("ar")
    /** The site's Gregorian locale: `ar-SY`, with its own Syrian month names. */
    private val gregorianLocale = Locale.forLanguageTag("ar-SY")

    private val hijriFull = hijriFormatter("d MMMM yyyy")
    private val gregorianFull = gregorianFormatter("d MMMM yyyy")
    private val hijriMonthDay = hijriFormatter("d MMMM")
    private val gregorianMonthDay = gregorianFormatter("d MMMM")
    private val hijriWeekday = hijriFormatter("EEEE d MMMM")
    private val gregorianWeekday = gregorianFormatter("EEEE d MMMM")
    private val hijriAxis = hijriFormatter("d MMM")
    private val gregorianAxis = gregorianFormatter("d MMM")

    /** `ar-SA` appends the Hijri era to its year; `ar-SY` appends none. */
    private const val HIJRI_ERA = " هـ"

    private fun hijriFormatter(pattern: String): DateTimeFormatter =
        DateTimeFormatter.ofPattern(pattern, arabic)
            .withChronology(HijrahChronology.INSTANCE)
            .withDecimalStyle(DecimalStyle.STANDARD)

    private fun gregorianFormatter(pattern: String): DateTimeFormatter =
        DateTimeFormatter.ofPattern(pattern, gregorianLocale)
            .withDecimalStyle(DecimalStyle.STANDARD)

    private fun isHijri(): Boolean = DateCalendarState.current == MeResponseDateCalendar.HIJRI

    private fun format(
        day: LocalDate,
        hijri: DateTimeFormatter,
        gregorian: DateTimeFormatter,
    ): String =
        if (isHijri()) hijri.format(HijrahDate.from(day)) else gregorian.format(day)

    private fun era(): String = if (isHijri()) HIJRI_ERA else ""

    /**
     * An ISO instant as `23 شعبان 1448 هـ` or `31 يناير 2027 م`, by the choice.
     *
     * The date is resolved in the device's zone, because that is the day the
     * member is living in — the same choice the site's `Intl` call makes. A string
     * that is not an instant is shown as it came rather than blanked.
     */
    fun label(iso: String): String = label(iso, ZoneId.systemDefault())

    /** The same sentence in a named zone, for a surface that also shows Damascus time. */
    fun label(iso: String, zone: ZoneId): String {
        val local = runCatching { ZonedDateTime.ofInstant(Instant.parse(iso), zone) }
            .getOrElse { return iso }
        return format(local.toLocalDate(), hijriFull, gregorianFull) + era()
    }

    /**
     * A calendar day (`2026-01-01`) as the same sentence.
     *
     * An expense is dated, not timestamped, and SpendTrack's rows carry that day:
     * the site formats it with the same `Intl` call over `parseISO(date)`
     * (`expense-list.tsx`), so the day is read as a local date rather than as an
     * instant at UTC midnight — which in a zone behind UTC would print the day
     * before.
     */
    fun labelDay(day: String): String {
        val local = runCatching { LocalDate.parse(day) }.getOrElse { return day }
        return format(local, hijriFull, gregorianFull) + era()
    }

    /** A calendar day without its year, as the news archive strip prints it. */
    fun labelMonthDay(day: String): String {
        val local = runCatching { LocalDate.parse(day) }.getOrElse { return day }
        return format(local, hijriMonthDay, gregorianMonthDay)
    }

    /** An ISO instant's weekday and day, as the chat separator prints them. */
    fun labelWeekday(iso: String): String = labelWeekday(iso, ZoneId.systemDefault())

    /** The same separator in a named zone, so a test can hold the day still. */
    fun labelWeekday(iso: String, zone: ZoneId): String {
        val local = runCatching { ZonedDateTime.ofInstant(Instant.parse(iso), zone) }
            .getOrElse { return iso }
        return format(local.toLocalDate(), hijriWeekday, gregorianWeekday)
    }

    /** A short day label under a chart marker, with no year and no era marker. */
    fun labelAxis(day: String): String {
        val local = runCatching { LocalDate.parse(day) }.getOrElse { return day }
        return format(local, hijriAxis, gregorianAxis)
    }
}
