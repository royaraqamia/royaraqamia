import { describe, expect, it } from 'vitest';

import { advanceSyncCursor, parseSyncCursor } from '@/shared/contracts/sync';

describe('parseSyncCursor', () => {
  it('treats an absent cursor as the first page', () => {
    expect(parseSyncCursor(null)).toEqual({ ok: true, since: null });
  });

  it('accepts a strict ISO-8601 instant, with Z or an offset', () => {
    expect(parseSyncCursor('2026-10-01T00:00:00.000Z')).toEqual({
      ok: true,
      since: '2026-10-01T00:00:00.000Z',
    });
    expect(parseSyncCursor('2026-10-01T00:00:00+03:00')).toEqual({
      ok: true,
      since: '2026-10-01T00:00:00+03:00',
    });
  });

  it('accepts a real leap day and refuses one that does not exist', () => {
    expect(parseSyncCursor('2024-02-29T00:00:00.000Z').ok).toBe(true);
    expect(parseSyncCursor('2026-02-29T00:00:00.000Z')).toEqual({ ok: false });
  });

  it('refuses a date that would roll over instead of existing', () => {
    expect(parseSyncCursor('2026-02-30T00:00:00.000Z')).toEqual({ ok: false });
    expect(parseSyncCursor('2026-04-31T00:00:00.000Z')).toEqual({ ok: false });
  });

  it('refuses unparseable and non-instant values', () => {
    for (const raw of [
      'not-a-date',
      '',
      '2026-10-01',
      '2026-10-01 00:00:00',
      '2026-10-01T00:00:00',
    ]) {
      expect(parseSyncCursor(raw)).toEqual({ ok: false });
    }
  });
});

describe('advanceSyncCursor', () => {
  it('keeps the cursor it started from on an empty page', () => {
    expect(advanceSyncCursor('2026-10-01T00:00:00.000Z', [])).toBe('2026-10-01T00:00:00.000Z');
  });

  it('returns the newest stamp in the page, ignoring absent ones', () => {
    expect(
      advanceSyncCursor(null, [
        null,
        '2026-10-01T00:00:00.000Z',
        undefined,
        '2026-10-03T00:00:00.000Z',
        '2026-10-02T00:00:00.000Z',
      ])
    ).toBe('2026-10-03T00:00:00.000Z');
  });

  it('never moves the cursor backwards', () => {
    expect(advanceSyncCursor('2026-10-05T00:00:00.000Z', ['2026-10-01T00:00:00.000Z'])).toBe(
      '2026-10-05T00:00:00.000Z'
    );
  });
});
