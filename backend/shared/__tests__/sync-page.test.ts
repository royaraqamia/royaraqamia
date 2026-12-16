import { describe, expect, it } from 'vitest';

import {
  afterSyncPosition,
  decodeSyncCursor,
  encodeSyncCursor,
  positionFor,
} from '@/backend/shared/sync-page';

const STAMP = '2026-12-01T08:00:00.123456+00:00';
const ID = '22222222-2222-7222-8222-000000000001';

describe('sync cursor', () => {
  it('round-trips a per-table position through the opaque token', () => {
    const token = encodeSyncCursor({
      flashcards: { stamp: STAMP, id: ID },
      flashcard_decks: null,
    });

    expect(token).toMatch(/^v1\./);
    expect(decodeSyncCursor(token)).toEqual({
      since: null,
      positions: { flashcards: { stamp: STAMP, id: ID } },
    });
  });

  it('has nothing to resume from before the first pull', () => {
    expect(decodeSyncCursor(null)).toEqual({ since: null, positions: {} });
    expect(encodeSyncCursor({ flashcards: null })).toBeNull();
  });

  it('reads a pre-paging ISO cursor as a stamp for every table', () => {
    const cursor = decodeSyncCursor('2026-12-01T07:30:00.000Z');

    expect(cursor.since).toBe('2026-12-01T07:30:00.000Z');
    expect(positionFor(cursor, 'flashcards')).toEqual(
      cursor.since && {
        stamp: cursor.since,
        id: null,
      }
    );
    expect(positionFor(cursor, 'flashcard_decks')).toEqual(
      cursor.since && {
        stamp: cursor.since,
        id: null,
      }
    );
  });

  it('prefers a table position over the legacy stamp', () => {
    const token = encodeSyncCursor({ flashcards: { stamp: STAMP, id: ID } });
    const cursor = { ...decodeSyncCursor(token), since: '2026-12-01T07:30:00.000Z' };

    expect(positionFor(cursor, 'flashcards')).toEqual({ stamp: STAMP, id: ID });
    expect(positionFor(cursor, 'flashcard_decks')).toEqual({
      stamp: '2026-12-01T07:30:00.000Z',
      id: null,
    });
  });

  it('refuses a token it did not write', () => {
    expect(() => decodeSyncCursor('v1.not-base64-json')).toThrow();
    expect(() => decodeSyncCursor('not-a-date')).toThrow();
    // An id reaches an `or()` predicate: a client's own string may not be one.
    const forged = Buffer.from(JSON.stringify({ flashcards: [STAMP, 'x),and(1.eq.1'] })).toString(
      'base64url'
    );
    expect(() => decodeSyncCursor(`v1.${forged}`)).toThrow();
  });

  it('starts after the stamp, and after the id inside that stamp', () => {
    expect(afterSyncPosition({ stamp: STAMP, id: null })).toBe(
      'server_updated_at.gt.2026-12-01T08:00:00.123456+00:00'
    );
    expect(afterSyncPosition({ stamp: STAMP, id: ID })).toBe(
      'server_updated_at.gt.2026-12-01T08:00:00.123456+00:00,' +
        `and(server_updated_at.eq.2026-12-01T08:00:00.123456+00:00,id.gt.${ID})`
    );
  });

  it('round-trips the issue time and orders short links by code', () => {
    const issuedAt = '2026-12-01T08:05:00.000Z';
    const token = encodeSyncCursor({
      short_links: { stamp: STAMP, id: 'abc123', issuedAt },
    });
    expect(decodeSyncCursor(token).positions.short_links).toEqual({
      stamp: STAMP,
      id: 'abc123',
      issuedAt,
    });
    expect(afterSyncPosition({ stamp: STAMP, id: 'abc123' }, 'code')).toBe(
      'server_updated_at.gt.2026-12-01T08:00:00.123456+00:00,' +
        'and(server_updated_at.eq.2026-12-01T08:00:00.123456+00:00,code.gt.abc123)'
    );
  });
});
