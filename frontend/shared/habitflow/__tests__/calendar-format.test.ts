import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { setActiveDateCalendar } from '@/frontend/shared/date-calendar-active';
import { formatCalendarDate } from '@/shared/date-display';
import {
  formatArabicDate,
  extractDayNumber,
  isDayFrozen,
  pluralize,
} from '@/frontend/shared/habitflow/calendar-format';
import type { HabitLog } from '@/shared/contracts/habitflow';

function log(date: string, completed: boolean, kind?: HabitLog['kind']): HabitLog {
  return {
    id: `l-${date}`,
    habitId: 'h1',
    date,
    completed,
    completedAt: null,
    kind,
  };
}

beforeEach(() => {
  setActiveDateCalendar('gregorian');
});

afterEach(() => {
  setActiveDateCalendar('hijri');
});

describe('formatArabicDate', () => {
  it('formats a valid YYYY-MM-DD date into Arabic text', () => {
    for (const date of ['2026-08-18', '2026-01-05']) {
      expect(formatArabicDate(date)).toBe(
        formatCalendarDate(date, 'gregorian', { weekday: 'long' })
      );
    }
  });

  it('reads the same day in the active calendar', () => {
    const gregorian = formatArabicDate('2026-08-18');
    setActiveDateCalendar('hijri');
    const hijri = formatArabicDate('2026-08-18');

    expect(hijri).not.toBe(gregorian);
    expect(hijri).toContain('1448');
  });

  it('returns the input unchanged when the date is not parseable', () => {
    expect(formatArabicDate('bad')).toBe('bad');
    expect(formatArabicDate('')).toBe('');
  });
});

describe('extractDayNumber', () => {
  it('extracts the day from a YYYY-MM-DD string', () => {
    expect(extractDayNumber('2026-08-18')).toBe(18);
    expect(extractDayNumber('2026-08-01')).toBe(1);
  });

  it('reads the day number in the active calendar', () => {
    setActiveDateCalendar('hijri');
    expect(extractDayNumber('2026-08-18')).toBe(5);
  });

  it('falls back to 1 for unparseable input', () => {
    expect(extractDayNumber('garbage')).toBe(1);
  });
});

describe('isDayFrozen', () => {
  it('returns true only when a skip exists and nothing was completed', () => {
    expect(isDayFrozen([log('2026-08-01', false, 'skip')])).toBe(true);
    expect(isDayFrozen([log('2026-08-01', false, 'skip'), log('2026-08-01', true)])).toBe(false);
    expect(isDayFrozen([log('2026-08-01', false, 'miss')])).toBe(false);
    expect(isDayFrozen([log('2026-08-01', true)])).toBe(false);
    expect(isDayFrozen([])).toBe(false);
  });
});

describe('pluralize', () => {
  const forms = { one: 'عادة', two: 'عادتين', few: 'عادات', other: 'عادة' };

  it('applies the Arabic singular/dual/plural categories', () => {
    expect(pluralize(1, forms)).toBe('عادة');
    expect(pluralize(2, forms)).toBe('عادتين');
    expect(pluralize(3, forms)).toBe('عادات');
    expect(pluralize(10, forms)).toBe('عادات');
    expect(pluralize(11, forms)).toBe('عادة');
    expect(pluralize(0, forms)).toBe('عادة');
  });
});
