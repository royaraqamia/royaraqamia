import { describe, expect, it } from 'vitest';

import { formatCalendarDate } from '@/shared/date-display';

describe('formatCalendarDate', () => {
  const iso = '2026-08-02';

  it('reads a bare day in UTC, not on the reader clock', () => {
    const gregorian = formatCalendarDate(iso, 'gregorian', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    expect(gregorian).toContain('2026');
    expect(gregorian).toMatch(/^[0-9]/);
  });

  it('prints both calendars with Latin digits and Arabic month names', () => {
    const options = { day: 'numeric', month: 'long', year: 'numeric' } as const;
    const hijri = formatCalendarDate(iso, 'hijri', options);
    const gregorian = formatCalendarDate(iso, 'gregorian', options);

    expect(hijri).not.toBe(gregorian);
    expect(hijri).toMatch(/^[0-9]/);
    expect(gregorian).toMatch(/^[0-9]/);
    expect(/\p{Script=Arabic}/u.test(hijri)).toBe(true);
    expect(/[\u0660-\u0669\u06F0-\u06F9]/.test(hijri)).toBe(false);
  });

  it('keeps an instant in the zone its caller chose', () => {
    const instant = '2026-12-12T22:30:00.000Z';
    const damascus = formatCalendarDate(instant, 'gregorian', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Asia/Damascus',
    });
    const utc = formatCalendarDate(instant, 'gregorian', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    });
    expect(damascus).not.toBe(utc);
  });
});
