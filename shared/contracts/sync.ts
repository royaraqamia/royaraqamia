/**
 * The Local Store pull's cursor contract (ADR-0060).
 *
 * Every `GET <app>/api/sync` endpoint reads a `?since=` cursor from the device,
 * passes it to the store, and answers with the cursor the next pull starts
 * from. Three rules live here so every product applies the same ones:
 *
 * - an unparseable cursor is refused before it reaches Postgres;
 * - a cursor advances to the newest `server_updated_at` in the page (or stays
 *   where it was when the page is empty);
 * - the same value is compared on both sides of the wire.
 */

const ISO_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export type ParsedSyncCursor = { ok: true; since: string | null } | { ok: false };

/**
 * Interprets a strict ISO-8601 instant. `Date.parse` alone is not strict
 * enough: it rolls `2026-02-30` over to March 2, which Postgres then rejects,
 * so the calendar date is checked against the calendar itself.
 */
export function parseSyncCursor(raw: string | null): ParsedSyncCursor {
  if (raw === null) return { ok: true, since: null };

  const match = ISO_INSTANT.exec(raw);
  if (!match) return { ok: false };

  const [, year, month, day, hour, minute, second, zone] = match;
  const y = Number(year);
  const mo = Number(month);
  const d = Number(day);
  const h = Number(hour);
  const mi = Number(minute);
  const s = Number(second);

  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) {
    return { ok: false };
  }

  // `Date.UTC` maps years 0-99 to 1900-1999, so set the year explicitly.
  const calendar = new Date(0);
  calendar.setUTCFullYear(y, mo - 1, d);
  calendar.setUTCHours(0, 0, 0, 0);
  if (
    calendar.getUTCFullYear() !== y ||
    calendar.getUTCMonth() !== mo - 1 ||
    calendar.getUTCDate() !== d
  ) {
    return { ok: false };
  }

  if (zone !== 'Z') {
    if (!zone) return { ok: false };
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMinutes = Number(zone.slice(4, 6));
    if (offsetHours > 23 || offsetMinutes > 59) return { ok: false };
  }

  return { ok: true, since: raw };
}

/**
 * The pull's cursor: the newest stamp in the page, or the one it started from.
 * Every table in a pull is read in the same pass, so the page cannot leave a
 * stamp behind for the next pull to skip.
 */
export function advanceSyncCursor(
  since: string | null,
  stamps: ReadonlyArray<string | null | undefined>
): string | null {
  let cursor = since ?? null;
  for (const stamp of stamps) {
    if (typeof stamp === 'string' && (cursor === null || stamp > cursor)) cursor = stamp;
  }
  return cursor;
}
