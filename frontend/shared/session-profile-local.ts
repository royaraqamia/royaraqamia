import type { MemberGender } from '@/shared/contracts/users';
import type { DateCalendar } from '@/shared/date-calendar';

/**
 * The account's profile row, remembered on this device so `/account` and every
 * label the shell draws paint before the session check and `/api/me` answer
 * (ADR-0268, #2399).
 *
 * `SessionProvider` is root chrome, so the generic read cache is the wrong shape
 * for it: its hook and snapshot would enter every route's initial JavaScript.
 * The profile is one small object per account, so it gets a dedicated
 * `localStorage` entry keyed by the account id, read through
 * `useSyncExternalStore` — the same budget rule as the homepage strip.
 *
 * `isAdmin` is deliberately not stored: an allowlist is authorization truth, and
 * it is never painted from the device. The server is the only source for it.
 *
 * The entry is a paint, not a credential: every write still needs the session
 * cookie, and its absence makes the entry unreadable — sign-out removes it and
 * the expiry path does the same.
 */
export interface CachedProfile {
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  username: string | null;
  bio: string | null;
  gender: MemberGender | null;
  dateCalendar: DateCalendar;
}

const PREFIX = 'royaraqamia:session-profile:v1:';

/** The stored shape a `/api/me` answer becomes. `isAdmin` is deliberately dropped. */
export function toCachedProfile(profile: {
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  username: string | null;
  bio: string | null;
  gender: MemberGender | null;
  dateCalendar: DateCalendar | null;
}): CachedProfile {
  return {
    name: profile.name,
    email: profile.email,
    avatarUrl: profile.avatarUrl,
    username: profile.username,
    bio: profile.bio,
    gender: profile.gender,
    dateCalendar: profile.dateCalendar ?? 'hijri',
  };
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
 * A stored row, or `null` when it is not one. Shape-checked field by field so a
 * snapshot written by an older schema cannot paint a value with another
 * meaning: an unknown field falls back to the safe empty one.
 */
export function parseCachedProfile(raw: string | null): CachedProfile | null {
  if (raw === null) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const row = parsed as Record<string, unknown>;
    return {
      name: text(row.name),
      email: text(row.email),
      avatarUrl: text(row.avatarUrl),
      username: text(row.username),
      bio: text(row.bio),
      gender: row.gender === 'masculine' || row.gender === 'feminine' ? row.gender : null,
      dateCalendar: row.dateCalendar === 'gregorian' ? 'gregorian' : 'hijri',
    };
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

export function readCachedProfile(userId: string): CachedProfile | null {
  return parseCachedProfile(readCachedProfileRaw(userId));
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

/** Sign-out and expiry: the account's name and bio leave this device with the pointer. */
export function clearCachedProfile(userId: string | null): void {
  if (!userId) return;

  try {
    browserStorage()?.removeItem(storageKey(userId));
  } catch {
    // Nothing here can fail a sign-out.
  }
}
