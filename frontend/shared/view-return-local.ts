/**
 * Where the member last left a tab's page, on this device (#2401).
 *
 * Leaving a route unmounts it (ADR-0268's context), so a scroll offset cannot
 * be kept in memory the way the door keeps its drawn tabs: it has to be written
 * down. This is that record — one offset per tab destination, written while the
 * page is scrolled and read when the member comes back to it (ADR-0270).
 *
 * It is a view, not account data. The offset names nothing about the member and
 * is the same number the page already told them by scrolling that far, so one
 * store serves the device rather than one partition per identity: signing out
 * and in again does not have to throw away "you were here".
 *
 * The record is bounded on purpose. A stored offset is only useful while the
 * page it names still holds roughly the content it did — a week-old position in
 * a feed is a number without a place — so an old record is dropped on read, and
 * the store keeps the eight most recent destinations rather than growing with
 * every route the member ever opens.
 */

/** One destination's recorded position. */
export interface ViewRecord {
  /** The document's scroll offset, in CSS pixels. */
  y: number;
  /** Epoch milliseconds of the write, so the oldest record can be dropped. */
  at: number;
}

/** The versioned key: a shape change is a new key, never a migration. */
const STORAGE_KEY = 'royaraqamia:view-return:v1';

/** More destinations than this and the least recently visited one goes. */
export const VIEW_RETURN_MAX_RECORDS = 8;

/**
 * A record older than this is not restored. The page has had days of new
 * posts, messages and rows since; landing in the middle of it is not "where you
 * were", it is a position without a place.
 */
export const VIEW_RETURN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A return note is consumed by the arrival it names. It expires because a note
 * that never landed (a prevented click, an aborted navigation) must not restore
 * an offset on some later visit of its own.
 */
export const TAB_RETURN_MARK_TTL_MS = 4000;

/** Below this the page was barely scrolled; restoring it is a flicker, not a place. */
export const RESTORE_MIN_Y = 24;

function isOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseRecord(value: unknown, now: number): ViewRecord | null {
  if (value === null || typeof value !== 'object') return null;

  const record = value as Partial<ViewRecord>;
  if (!isOffset(record.y) || !isOffset(record.at)) return null;
  if (now - record.at > VIEW_RETURN_MAX_AGE_MS) return null;

  return { y: Math.round(record.y), at: record.at };
}

/** The whole store, sanitised: unknown shapes and expired records are dropped. */
export function readViewRecords(now = Date.now()): Record<string, ViewRecord> {
  if (typeof window === 'undefined') return {};

  let parsed: unknown;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

  const records: Record<string, ViewRecord> = {};
  for (const [pathname, value] of Object.entries(parsed as Record<string, unknown>)) {
    const record = parseRecord(value, now);
    if (record) records[pathname] = record;
  }

  return records;
}

/** The offset recorded for a destination, or `null` when there is none to restore. */
export function readView(pathname: string, now = Date.now()): number | null {
  const record = readViewRecords(now)[pathname];
  return record ? record.y : null;
}

/**
 * Records where the member left `pathname`.
 *
 * A failed write (a full quota, a disabled store) is deliberately silent: the
 * page is already where it is, and a missing record only means the next return
 * starts at the top — the behaviour before this record existed.
 */
export function writeView(pathname: string, y: number, now = Date.now()): void {
  if (typeof window === 'undefined' || !isOffset(y)) return;

  const records = readViewRecords(now);
  records[pathname] = { y: Math.round(y), at: now };

  const kept = Object.entries(records)
    .sort((a, b) => a[1].at - b[1].at)
    .slice(-VIEW_RETURN_MAX_RECORDS);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // The return is a nicety; losing it must not cost the navigation.
  }
}

/** Test seam: a fresh page load is a fresh module, and so is a fresh store. */
export function clearViewRecords(): void {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear if the store cannot be written.
  }
}

/**
 * The note that this arrival is a return, so its page restores its offset while
 * every other arrival starts at the top.
 *
 * Two things make one: the bar's press on a slot (`BottomTabBar`), and a
 * traversal inside the document — which is how most tab returns arrive, because
 * the press that names the entry behind is turned into `router.back()` before
 * the link's handler runs (`NavHistoryTracker`), and the back button never
 * passes through the bar at all.
 *
 * A cold load, a reload, a shared link and a push leave no note: each of them
 * must not jump into the middle of a page the member has not seen yet.
 */
let mark: { pathname: string; at: number } | null = null;

/** The member is returning to `pathname`: the arrival restores its offset. */
export function markTabReturn(pathname: string, now = Date.now()): void {
  mark = { pathname, at: now };
}

/**
 * True when this arrival at `pathname` is a return, and only once: the note is
 * consumed so a later visit is not restored by a stale one.
 */
export function consumeTabReturn(pathname: string, now = Date.now()): boolean {
  const current = mark;
  mark = null;

  return (
    current !== null && current.pathname === pathname && now - current.at <= TAB_RETURN_MARK_TTL_MS
  );
}

/** Test seam: a note from another case must not decide this one. */
export function resetTabReturn(): void {
  mark = null;
}
