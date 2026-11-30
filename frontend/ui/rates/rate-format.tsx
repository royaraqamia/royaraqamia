'use client';

import { formatDisplayDate } from '@/frontend/shared/format';

export function formatRate(value: number): string {
  return new Intl.NumberFormat('ar-SA-u-nu-latn', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * The board's date, in the one calendar the member reads. A bare `YYYY-MM-DD`
 * is a calendar day, so it is pinned to UTC by the shared formatter; an instant
 * keeps the reader's zone.
 */
export function formatRateDateLabel(value: string | null): string {
  if (!value) return '—';
  return formatDisplayDate(value, { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Old names kept for call sites that still import them; both read the active choice. */
export const formatDateLabel = formatRateDateLabel;
export const formatHijriDateLabel = formatRateDateLabel;
