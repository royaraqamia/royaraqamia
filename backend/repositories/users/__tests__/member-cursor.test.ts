import { describe, expect, it } from 'vitest';

import {
  decodeMemberCursor,
  encodeMemberCursor,
  memberCursorFilter,
} from '@/backend/repositories/users/member-cursor';

describe('memberCursor', () => {
  const cursor = {
    createdAt: '2026-01-01T10:00:00.000Z',
    id: '11111111-1111-4111-8111-111111111111',
  };

  it('round-trips the page sort key', () => {
    expect(decodeMemberCursor(encodeMemberCursor(cursor))).toEqual(cursor);
  });

  it('refuses a value that could break out of the PostgREST filter', () => {
    expect(decodeMemberCursor('not-a-cursor')).toBeNull();
    expect(
      decodeMemberCursor(
        Buffer.from(JSON.stringify({ c: cursor.createdAt, i: 'x),or(id.eq.y' })).toString(
          'base64url'
        )
      )
    ).toBeNull();
  });

  it('selects rows strictly after the cursor in created_at DESC, id DESC order', () => {
    expect(memberCursorFilter(cursor)).toBe(
      `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`
    );
  });
});
