import { z } from 'zod';

/**
 * Keyset cursor for the public member directory.
 *
 * The directory is ordered `created_at DESC, id DESC`. A cursor is the sort key
 * of the last row of a page, so a new verified signup inserted at the head can
 * never make the next page repeat or skip a row the way an offset would.
 *
 * The value is opaque to clients and re-validated on decode because it is
 * interpolated into a PostgREST `or()` filter — the strict patterns keep the
 * filter's delimiters out of it.
 */
export interface MemberCursor {
  createdAt: string;
  id: string;
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const MemberCursorSchema = z.object({
  c: z.string().regex(ISO_TIMESTAMP),
  i: z.string().regex(UUID),
});

export function encodeMemberCursor(cursor: MemberCursor): string {
  return Buffer.from(JSON.stringify({ c: cursor.createdAt, i: cursor.id })).toString('base64url');
}

export function decodeMemberCursor(raw: string): MemberCursor | null {
  try {
    const parsed = MemberCursorSchema.safeParse(
      JSON.parse(Buffer.from(raw, 'base64url').toString())
    );
    if (!parsed.success) return null;
    return { createdAt: parsed.data.c, id: parsed.data.i };
  } catch {
    return null;
  }
}

/** PostgREST `or()` filter selecting rows strictly after `cursor`. */
export function memberCursorFilter(cursor: MemberCursor): string {
  return `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`;
}
