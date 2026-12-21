import {
  formatDigestDayShort as formatDigestDayShortFor,
  formatDigestDate as formatDigestDateFor,
} from '@/shared/contracts/news-constants';

import { activeDateCalendar } from '@/frontend/shared/date-calendar-active';
import { dateDisplayLocale } from '@/shared/date-display';

/** The digest's dates, bound to the browser's active calendar (ADR-0098). */
export function formatDigestDate(date: string): string {
  return formatDigestDateFor(date, activeDateCalendar());
}

/** The archive strip's short date, bound to the same choice. */
export function formatDigestDayShort(date: string): string {
  return formatDigestDayShortFor(date, activeDateCalendar());
}

/**
 * The publication's root host for the card's source line: no scheme, no path
 * and no `www.` prefix. An unparseable link draws nothing rather than guessing.
 */
export function sourceDomain(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * «قبل 4 ساعات» for a source timestamp — the shared formatter, re-exported.
 *
 * It moved to `shared/relative-time.ts` when the community card needed the same
 * sentence: one clock, so a story and a post beside it cannot round differently.
 */
export { formatRelativeTime } from '@/shared/relative-time';

/**
 * When a snapshot was taken, in the reader's own clock (#555).
 *
 * The digest's date says which morning it reports; this says when the reader
 * last saw it, which is the difference between "yesterday's news" and "the news
 * as it stood when I last had a connection". A timestamp the clock cannot parse
 * renders nothing rather than an epoch fallback.
 */
export function formatCapturedAt(iso: string, locale?: string): string | null {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;

  const calendar = activeDateCalendar();
  return new Intl.DateTimeFormat(locale ?? dateDisplayLocale(calendar), {
    dateStyle: 'medium',
    timeStyle: 'short',
    calendar: calendar === 'hijri' ? 'islamic-umalqura' : 'gregory',
    numberingSystem: 'latn',
  }).format(parsed);
}
