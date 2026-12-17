import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/date-calendar';
import {
  ASSISTANT_DEFAULT_VOICE,
  type AssistantVoice,
} from '@/shared/contracts/assistant-identity-constants';
import type { MemberGender } from '@/shared/contracts/users';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';

/**
 * The account's painted profile, remembered on this device so `/account` draws
 * its card before the session check and `/api/me` answer (ADR-0268, #2399).
 *
 * `SessionProvider` is root chrome, so the generic read cache is the wrong shape
 * for it: its hook and snapshot would enter every route's initial JavaScript.
 * The card's fields are a few short strings per account, so they get a dedicated
 * `localStorage` entry keyed by the account id, read through
 * `useSyncExternalStore` — the same budget rule as the homepage strip.
 *
 * The entry mirrors the whole `/api/me` answer the account surfaces draw —
 * name, email, handle, bio, gender wording, calendar choice and the Admin flag —
 * plus the member's assistant identity cache. The server still answers first
 * whenever it can; the copy is only what keeps the offline paint identical to
 * the online one. `isAdmin` is a display copy here by the owner's decision, and
 * every write still needs the live session cookie.
 *
 * The entry is a paint, not a credential: sign-out and the expiry path remove it
 * (ADR-0031).
 */
export interface CachedProfile {
  name: string | null;
  avatarUrl: string | null;
  bio: string | null;
  email: string | null;
  username: string | null;
  gender: MemberGender | null;
  dateCalendar: DateCalendar;
  isAdmin: boolean;
  assistantName: string | null;
  assistantVoice: AssistantVoice;
  assistantAvatarUrl: string | null;
}

const PREFIX = 'royaraqamia:session-profile:v1:';

/** The shape a `/api/me` answer becomes, preserving the assistant fields from the last entry. */
export function toCachedProfile(
  profile: {
    name: string | null;
    avatarUrl: string | null;
    bio: string | null;
    email: string | null;
    username: string | null;
    gender: MemberGender | null;
    dateCalendar: DateCalendar;
    isAdmin: boolean;
  },
  previous: CachedProfile | null = null
): CachedProfile {
  return {
    name: profile.name,
    avatarUrl: profile.avatarUrl,
    bio: profile.bio,
    email: profile.email,
    username: profile.username,
    gender: profile.gender,
    dateCalendar: profile.dateCalendar,
    isAdmin: profile.isAdmin,
    assistantName: previous?.assistantName ?? null,
    assistantVoice: previous?.assistantVoice ?? ASSISTANT_DEFAULT_VOICE,
    assistantAvatarUrl: previous?.assistantAvatarUrl ?? null,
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

function genderOf(value: unknown): MemberGender | null {
  return value === 'masculine' || value === 'feminine' ? value : null;
}

function calendarOf(value: unknown): DateCalendar {
  return value === 'hijri' || value === 'gregorian' ? value : DEFAULT_DATE_CALENDAR;
}

function voiceOf(value: unknown): AssistantVoice {
  return value === 'feminine' || value === 'masculine' ? value : ASSISTANT_DEFAULT_VOICE;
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
    return {
      name: text(row.name),
      avatarUrl: text(row.avatarUrl),
      bio: text(row.bio),
      email: text(row.email),
      username: text(row.username),
      gender: genderOf(row.gender),
      dateCalendar: calendarOf(row.dateCalendar),
      isAdmin: row.isAdmin === true,
      assistantName: text(row.assistantName),
      assistantVoice: voiceOf(row.assistantVoice),
      assistantAvatarUrl: text(row.assistantAvatarUrl),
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

/** Updates the assistant fields inside the account's cached profile entry. */
export function writeCachedAssistantIdentity(
  userId: string,
  identity: Pick<AssistantIdentity, 'name' | 'voice' | 'avatarUrl'>
): boolean {
  const previous = parseCachedProfile(readCachedProfileRaw(userId));
  return writeCachedProfile(userId, {
    ...(previous ?? {
      name: null,
      avatarUrl: null,
      bio: null,
      email: null,
      username: null,
      gender: null,
      dateCalendar: DEFAULT_DATE_CALENDAR,
      isAdmin: false,
    }),
    assistantName: identity.name ?? null,
    assistantVoice: identity.voice ?? ASSISTANT_DEFAULT_VOICE,
    assistantAvatarUrl: identity.avatarUrl ?? null,
  });
}

/** Writes one changed profile field the server accepted, preserving the assistant fields. */
export function patchCachedProfile(userId: string, patch: Partial<CachedProfile>): boolean {
  const previous = parseCachedProfile(readCachedProfileRaw(userId));
  if (!previous) return false;
  return writeCachedProfile(userId, { ...previous, ...patch });
}

/** Sign-out and expiry: the account's name, bio and remembered fields leave with the identity pointer. */
export function clearCachedProfile(userId: string | null): void {
  if (!userId) return;

  try {
    browserStorage()?.removeItem(storageKey(userId));
  } catch {
    // Nothing here can fail a sign-out.
  }
}
