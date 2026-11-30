import type { HabitLog } from '@/shared/contracts/habitflow';
import { activeDateCalendar } from '@/frontend/shared/date-calendar-active';
import { formatDisplayDate } from '@/frontend/shared/format';
import { isoToHijri, toHijriParts } from '@/frontend/shared/hijri';

/**
 * Formats a date string (YYYY-MM-DD) into full localized Arabic text, in the
 * calendar the member is currently reading.
 */
export function formatArabicDate(dateStr: string): string {
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    return formatDisplayDate(dateStr, { weekday: 'long' });
  } catch {
    return dateStr;
  }
}

/**
 * The day number a cell shows, in the calendar the member reads. A stored
 * `YYYY-MM-DD` is a Gregorian day, so Hijri readers need the converted day.
 */
export function extractDayNumber(dateStr: string): number {
  const hijri = activeDateCalendar() === 'hijri';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return hijri ? isoToHijri(dateStr).day : Number(dateStr.slice(-2));
  }
  const fallback = new Date(dateStr);
  if (Number.isNaN(fallback.getTime())) return 1;
  return hijri ? toHijriParts(fallback).day : fallback.getDate();
}

/**
 * A day counts as frozen when a freeze (skip) was used AND no habit was
 * completed that day.
 */
export function isDayFrozen(dayLogs: HabitLog[]): boolean {
  const skipCount = dayLogs.filter((l) => l.kind === 'skip').length;
  const completedCount = dayLogs.filter((l) => l.completed).length;
  return skipCount > 0 && completedCount === 0;
}

export interface PluralForms {
  one: string;
  two: string;
  few: string;
  other: string;
}

/**
 * Returns the correct Arabic noun form for a count following the Arabic
 * plural categories: 1 (singular), 2 (dual), 3-10 (plural), 11+ (singular
 * accusative/genitive in construct).
 */
export function pluralize(count: number, forms: PluralForms): string {
  if (count === 1) return forms.one;
  if (count === 2) return forms.two;
  if (count >= 3 && count <= 10) return forms.few;
  return forms.other;
}
