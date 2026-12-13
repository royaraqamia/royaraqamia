/**
 * The shell badges' last numbers, on this device (ADR-0268, #2404).
 *
 * The Chats tab and the bell are root chrome: their providers mount in the
 * layout, so every route carries them and the generic read cache is the wrong
 * shape (ADR-0268's amendment). Each badge is one integer per account, kept in
 * its own `localStorage` key and read through `useSyncExternalStore`, so the
 * first client frame of a reopen paints the number the member last saw; the
 * boot answer and the badge's own reconcile settle the real count.
 *
 * The value is a paint, not a credential: the server answers every count, and a
 * sign-out removes the entry beside the profile it was painted next to.
 */
export type BadgeField = 'chat' | 'notifications';

const FIELDS: readonly BadgeField[] = ['chat', 'notifications'];
const PREFIX = 'royaraqamia:badge-counts:v1:';

function storageKey(userId: string, field: BadgeField): string {
  return `${PREFIX}${userId}:${field}`;
}

/** `localStorage`, or `null` where there is none — a server render, or a mode that throws. */
function browserStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** `null` for no copy, and for a value that is not a count: negative, fractional, another type. */
export function readBadgeCount(userId: string, field: BadgeField): number | null {
  try {
    const raw = browserStorage()?.getItem(storageKey(userId, field));
    if (raw === null || raw === undefined) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  } catch {
    return null;
  }
}

/** Record one badge's number. Only a count the server answered is written here. */
export function writeBadgeCount(userId: string, field: BadgeField, value: number): void {
  if (!Number.isFinite(value) || value < 0) return;

  try {
    browserStorage()?.setItem(storageKey(userId, field), String(Math.floor(value)));
  } catch {
    // A full or unavailable store costs the next boot its head start, nothing else.
  }
}

/** Sign-out and expiry: the account's numbers leave with the identity pointer. */
export function clearBadgeCounts(userId: string | null): void {
  if (!userId) return;

  try {
    const storage = browserStorage();
    if (!storage) return;
    for (const field of FIELDS) storage.removeItem(storageKey(userId, field));
  } catch {
    // Nothing here can fail a sign-out.
  }
}
