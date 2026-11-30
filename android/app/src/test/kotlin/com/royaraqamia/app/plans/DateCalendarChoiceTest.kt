package com.royaraqamia.app.plans

import com.royaraqamia.app.contracts.generated.MeResponseDateCalendar
import com.royaraqamia.app.shared.DateCalendarState
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId

/**
 * The one formatter every date surface asks, under both choices.
 *
 * The Hijri sentences are the ones `shared/fixtures/parity/hijri-dates.json` pins
 * against the site's `Intl` output. The Gregorian ones use the same Arabic month
 * names and ASCII digits, so a member who changes the setting sees the same
 * sentence shape with a different calendar — never two calendars at once.
 */
class DateCalendarChoiceTest {
    private val utc = ZoneId.of("UTC")
    private val instant = "2026-11-21T12:00:00Z"
    private val day = "2026-11-21"

    @After
    fun restoreDefaultCalendar() {
        DateCalendarState.set(MeResponseDateCalendar.HIJRI)
    }

    @Test
    fun `the default is the site's Hijri sentence`() {
        assertEquals(MeResponseDateCalendar.HIJRI, DateCalendarState.current)
        assertEquals("11 جمادى الآخرة 1448 هـ", PlanDates.label(instant, utc))
        assertEquals("11 جمادى الآخرة 1448 هـ", PlanDates.labelDay(day))
    }

    @Test
    fun `a Gregorian member reads one Gregorian sentence`() {
        DateCalendarState.set(MeResponseDateCalendar.GREGORIAN)

        assertEquals("21 تشرين الثاني 2026", PlanDates.label(instant, utc))
        assertEquals("21 تشرين الثاني 2026", PlanDates.labelDay(day))
    }

    @Test
    fun `the short forms follow the same choice`() {
        assertEquals("11 جمادى الآخرة", PlanDates.labelMonthDay(day))
        assertEquals("21 جمادى الآخرة", PlanDates.labelAxis("2026-12-01"))
        assertEquals("السبت 11 جمادى الآخرة", PlanDates.labelWeekday(instant, utc))

        DateCalendarState.set(MeResponseDateCalendar.GREGORIAN)

        assertEquals("21 تشرين الثاني", PlanDates.labelMonthDay(day))
        assertEquals("1 كانون الأول", PlanDates.labelAxis("2026-12-01"))
        assertEquals("السبت 21 تشرين الثاني", PlanDates.labelWeekday(instant, utc))
    }

    @Test
    fun `unreadable values pass through whatever the choice is`() {
        assertEquals("not-a-date", PlanDates.label("not-a-date"))
        assertEquals("not-a-day", PlanDates.labelDay("not-a-day"))
        assertEquals("not-a-day", PlanDates.labelMonthDay("not-a-day"))
        assertEquals("not-a-day", PlanDates.labelAxis("not-a-day"))
        assertEquals("not-a-date", PlanDates.labelWeekday("not-a-date", utc))
    }
}
