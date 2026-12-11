import { Buffer } from 'node:buffer';

/**
 * The server half of a paged pull: an opaque cursor that names where each owned
 * table's page stopped, and the PostgREST predicate that resumes after it.
 *
 * The token is opaque to the client on purpose — it is sent back unchanged as
 * `?since=` — so the page size and the tie-break can change without a client
 * release. The server is the only reader, and a token it cannot parse is a 400
 * before Postgres is touched, exactly as an unparseable date was.
 *
 * A cursor written before paging is a bare ISO instant (`2026-12-01T…Z`); it is
 * still accepted, as "both tables after that stamp, no tie-break", so a device
 * holding one converges onto the paged protocol on its next pull.
 */

/** Where one table's last delivered row sits in the `(server_updated_at, id)` walk. */
export interface SyncPosition {
  /** The row's own `server_updated_at`, kept exactly as PostgREST rendered it. */
  stamp: string;
  /** The row's id, or `null` for a legacy cursor that only carried a stamp. */
  id: string | null;
}

/** Per-table positions, keyed by table name (one cursor per table a pull reads). */
export type SyncPositions = Readonly<Record<string, SyncPosition | null | undefined>>;

export interface SyncCursor {
  /** The stamp a pre-paging cursor carried; applies to every table until a token replaces it. */
  since: string | null;
  positions: Readonly<Record<string, SyncPosition>>;
}

const TOKEN_PREFIX = 'v1.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(): Error {
  return new Error('the sync cursor is not a position');
}

/** Parses a token the server issued, refusing anything it did not write. */
function parseToken(raw: string): SyncCursor {
  const encoded = raw.slice(TOKEN_PREFIX.length);
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw invalid();

  // Null-prototype: the keys come from a client-supplied token, and a plain
  // object would turn a forged `__proto__` key into a prototype assignment.
  const positions: Record<string, SyncPosition> = Object.create(null);
  for (const [table, value] of Object.entries(payload as Record<string, unknown>)) {
    if (!Array.isArray(value) || value.length !== 2) throw invalid();
    const [stamp, id] = value as [unknown, unknown];
    if (typeof stamp !== 'string' || Number.isNaN(Date.parse(stamp))) throw invalid();
    // The id goes straight into an `or()` predicate; only a row id this server
    // issued may do that, never a client's arbitrary string.
    if (id !== null && (typeof id !== 'string' || !UUID.test(id))) throw invalid();
    positions[table] = { stamp, id };
  }
  return { since: null, positions };
}

/**
 * Reads `?since=` into the positions a pull resumes from.
 *
 * Throws for anything neither this server's token nor an instant; the controller
 * turns that into the 400 it already returned for a malformed date.
 */
export function decodeSyncCursor(raw: string | null | undefined): SyncCursor {
  if (!raw) return { since: null, positions: {} };
  if (raw.startsWith(TOKEN_PREFIX)) return parseToken(raw);
  if (Number.isNaN(Date.parse(raw))) throw invalid();
  return { since: raw, positions: {} };
}

/** The token to hand back, or `null` when the pull has nothing to resume from. */
export function encodeSyncCursor(positions: SyncPositions): string | null {
  const payload: Record<string, [string, string | null]> = {};
  for (const [table, position] of Object.entries(positions)) {
    if (position) payload[table] = [position.stamp, position.id];
  }
  if (Object.keys(payload).length === 0) return null;
  return TOKEN_PREFIX + Buffer.from(JSON.stringify(payload)).toString('base64url');
}

/** Where one table resumed from: its own position, else the legacy stamp, else the start. */
export function positionFor(cursor: SyncCursor, table: string): SyncPosition | null {
  return cursor.positions[table] ?? (cursor.since ? { stamp: cursor.since, id: null } : null);
}

/**
 * The `or` predicate that starts strictly after `position` in stamp-then-id
 * order. A legacy position has no id, so it is the plain `gt` on the stamp —
 * the same filter the pull ran before paging.
 */
export function afterSyncPosition(position: SyncPosition): string {
  const afterStamp = `server_updated_at.gt.${position.stamp}`;
  if (!position.id) return afterStamp;
  return `${afterStamp},and(server_updated_at.eq.${position.stamp},id.gt.${position.id})`;
}
