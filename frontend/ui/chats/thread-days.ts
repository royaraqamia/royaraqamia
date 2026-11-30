import type { ChatMessage } from '@/shared/contracts/chat';
import { activeDateCalendar } from '@/frontend/shared/date-calendar-active';
import { dateDisplayLocale, dateDisplayOptions } from '@/shared/date-display';

/**
 * The thread's date separators (#1111). The key that decides whether a
 * separator is drawn and the label that names it have to read one calendar, or
 * the thread disagrees with itself around midnight: slicing the ISO string
 * groups by UTC, while the label names the reader's local day.
 *
 * The label follows the reader's active calendar; the grouping key is the
 * reader's local calendar day in both calendars (a Hijri day begins and ends
 * with the Gregorian one), so a single stable key serves both. Both sides take
 * the same `timeZone`, which a test pins to make the boundary reproducible.
 */
type DayFormats = { label: Intl.DateTimeFormat; key: Intl.DateTimeFormat };
type DatedMessage = Pick<ChatMessage, 'createdAt'>;

function makeFormats(timeZone?: string): DayFormats {
  const zone = timeZone ? { timeZone } : {};
  const calendar = activeDateCalendar();
  return {
    label: new Intl.DateTimeFormat(dateDisplayLocale(calendar), {
      ...dateDisplayOptions(calendar, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: undefined,
      }),
      ...zone,
    }),
    // en-CA renders `YYYY-MM-DD`, the same shape `dayKey` used to slice out of
    // the ISO string.
    key: new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...zone,
    }),
  };
}

/** One formatter pair per calendar and zone; the choice can change at runtime. */
const FORMATS = new Map<string, DayFormats>();

function formatsFor(timeZone?: string): DayFormats {
  const key = `${activeDateCalendar()}:${timeZone ?? ''}`;
  const cached = FORMATS.get(key);
  if (cached) return cached;
  const formats = makeFormats(timeZone);
  FORMATS.set(key, formats);
  return formats;
}

/** The calendar day `iso` falls in, in the same zone the label uses. */
export function dayKey(iso: string, timeZone?: string): string {
  return formatsFor(timeZone).key.format(new Date(iso));
}

/** Whether the thread draws a separator before `message`. */
export function isNewDay(
  previous: DatedMessage | undefined,
  message: DatedMessage,
  timeZone?: string
): boolean {
  return !previous || dayKey(previous.createdAt, timeZone) !== dayKey(message.createdAt, timeZone);
}

/** The separator's text, e.g. «السبت، 27 جمادى الأولى». */
export function formatDaySeparator(at: string, timeZone?: string): string {
  return formatsFor(timeZone).label.format(new Date(at));
}
