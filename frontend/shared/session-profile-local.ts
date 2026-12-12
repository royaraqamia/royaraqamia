/**
 * The account's painted profile, remembered on this device so `/account` draws
 * its card before the session check and `/api/me` answer (ADR-0268, #2399).
 *
 * `SessionProvider` is root chrome, so the generic read cache is the wrong shape
 * for it: its hook and snapshot would enter every route's initial JavaScript.
 * The card is three short strings per account, so they get a dedicated
 * `localStorage` entry keyed by the account id, read through
 * `useSyncExternalStore` — the same budget rule as the homepage strip.
 *
 * Only what the card draws is stored. `isAdmin` is authorization truth and only
 * the server sets it; the email, the handle, the gender wording and the calendar
 * choice stay in the session state, which reconciles a moment later.
 *
 * The entry is a paint, not a credential: every write still needs the session
 * cookie, and its absence makes the entry unreadable — sign-out removes it and
 * the expiry path does the same.
 */
export interface CachedProfile {
  name: string | null;
  avatarUrl: string | null;
  bio: string | null;
}

const PREFIX = 'royaraqamia:session-profile:v1:';

/** The stored shape a `/api/me` answer becomes. */
export function toCachedProfile(profile: {
  name: string | null;
  avatarUrl: string | null;
  bio: string | null;
}): CachedProfile {
  return { name: profile.name, avatarUrl: profile.avatarUrl, bio: profile.bio };
}

function storageKey(userId: string): string {
  return `${PREFIX}${userId}`;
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

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * A stored card, or `null` when it is not one. Shape-checked field by field so a
 * snapshot written by an older schema cannot paint a value with another meaning.
 */
export function parseCachedProfile(raw: string | null): CachedProfile | null {
  if (raw === null) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const row = parsed as Record<string, unknown>;
    return { name: text(row.name), avatarUrl: text(row.avatarUrl), bio: text(row.bio) };
  } catch {
    return null;
  }
}

/** The raw stored value, so `useSyncExternalStore` gets a stable snapshot. */
export function readCachedProfileRaw(userId: string): string | null {
  try {
    return browserStorage()?.getItem(storageKey(userId)) ?? null;
  } catch {
    return null;
  }
}

export function writeCachedProfile(userId: string, profile: CachedProfile): boolean {
  try {
    const storage = browserStorage();
    if (!storage) return false;
    storage.setItem(storageKey(userId), JSON.stringify(profile));
    return true;
  } catch {
    // A full or unavailable store costs the next boot its head start, nothing else.
    return false;
  }
}

/** Sign-out and expiry: the account's name and bio leave with the identity pointer. */
export function clearCachedProfile(userId: string | null): void {
  if (!userId) return;

  try {
    browserStorage()?.removeItem(storageKey(userId));
  } catch {
    // Nothing here can fail a sign-out.
  }
}
