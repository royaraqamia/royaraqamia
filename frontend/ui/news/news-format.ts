import {
  formatDigestDayShort as formatDigestDayShortFor,
  formatDigestDate as formatDigestDateFor,
} from '@/shared/contracts/news-constants';
import { BookOpen, Cpu, Globe2, Landmark, Layers, TrendingUp, type LucideIcon } from 'lucide-react';

import { activeDateCalendar } from '@/frontend/shared/date-calendar-active';
import { dateDisplayLocale } from '@/shared/date-display';
import type { NewsCategory, NewsRegion } from '@/shared/contracts/news';

/** The digest's dates, bound to the browser's active calendar (ADR-0098). */
export function formatDigestDate(date: string): string {
  return formatDigestDateFor(date, activeDateCalendar());
}

/** The archive strip's short date, bound to the same choice. */
export function formatDigestDayShort(date: string): string {
  return formatDigestDayShortFor(date, activeDateCalendar());
}

/** The icon each category chip and story badge uses. */
export const NEWS_CATEGORY_ICONS: Record<NewsCategory, LucideIcon> = {
  tech: Cpu,
  politics: Landmark,
  religion: BookOpen,
  economy: TrendingUp,
  world: Globe2,
  other: Layers,
};

/** A tone per category, so a long digest is scannable without reading the chip. */
export const NEWS_CATEGORY_TONES: Record<NewsCategory, string> = {
  tech: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-300',
  politics: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  religion: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  economy: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  world: 'border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-300',
  other: 'border-border/60 bg-muted text-muted-foreground',
};

export const NEWS_REGION_ICONS: Record<NewsRegion, LucideIcon> = {
  arab: Globe2,
  islamic: BookOpen,
  world: Globe2,
};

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
