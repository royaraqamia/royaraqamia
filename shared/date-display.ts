import type { DateCalendar } from '@/shared/contracts/date-calendar';

/**
 * The one way a calendar day or an instant becomes text, on every surface.
 *
 * The caller passes the calendar explicitly. A browser gets it from the
 * session (`activeDateCalendar`); a server loader or a generated email passes
 * the member's stored choice. Nothing here reads a global, because a module
 * is shared by every request on the server.
 *
 * Both calendars keep Latin digits, as every numeral in this product does,
 * and Arabic month names. A bare `YYYY-MM-DD` is read in UTC: it is a day on
 * a calendar, not an instant on the reader's clock. An instant keeps the
 * time zone its caller chose.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function dateDisplayLocale(calendar: DateCalendar): string {
  return calendar === 'hijri' ? 'ar-SA' : 'ar-SY';
}

export function dateDisplayOptions(
  calendar: DateCalendar,
  options: Intl.DateTimeFormatOptions = {}
): Intl.DateTimeFormatOptions {
  return {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    calendar: calendar === 'hijri' ? 'islamic-umalqura' : 'gregory',
    numberingSystem: 'latn',
    ...options,
  };
}

export function formatCalendarDate(
  date: Date | string | number,
  calendar: DateCalendar,
  options: Intl.DateTimeFormatOptions = {}
): string {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return String(date);

  const resolved = dateDisplayOptions(calendar, options);
  if (typeof date === 'string' && DATE_ONLY.test(date) && !resolved.timeZone) {
    resolved.timeZone = 'UTC';
  }
  return new Intl.DateTimeFormat(dateDisplayLocale(calendar), resolved).format(parsed);
}
