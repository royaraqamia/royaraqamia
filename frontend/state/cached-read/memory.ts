import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { CachedEntry } from './types';

/**
 * The in-memory tier: one entry per identity and key for the life of the
 * document.
 *
 * It is what makes leaving a screen and coming back free even before the
 * synchronous snapshot is read: the answer is already an object, and a remount
 * finds it in the same tick. The snapshot and IndexedDB tiers are what survive
 * a reload; this one survives a route change.
 */
export type MemoryEntryTier = 'memory' | 'bootstrap';

interface MemoryRow<T> extends CachedEntry<T> {
  version: number;
}

const entries = new Map<string, MemoryRow<unknown>>();
/** Which rows still carry the cold-start payload's origin (#2609). */
const bootRows = new Set<string>();
const listeners = new Set<() => void>();
let revision = 0;
let purgeEpoch = 0;

function groupKey(identity: LocalIdentity, key: string): string {
  return `${identity}\u0000${key}`;
}

function notify(): void {
  revision += 1;
  for (const listener of listeners) listener();
}

/**
 * The entry this identity holds for `key`, or `null`. The returned object is
 * the stored one, so a render that reads it twice gets the same reference and
 * `useSyncExternalStore` cannot spin on a fresh object.
 */
export function readMemoryEntry<T>(
  identity: LocalIdentity,
  key: string,
  version: number
): CachedEntry<T> | null {
  const row = entries.get(groupKey(identity, key));
  if (!row || row.version !== version) return null;
  return row as CachedEntry<T>;
}

export function writeMemoryEntry<T>(
  identity: LocalIdentity,
  key: string,
  version: number,
  entry: CachedEntry<T>
): void {
  const group = groupKey(identity, key);
  entries.set(group, { ...entry, version });
  bootRows.delete(group);
  notify();
}

/**
 * Seeds one row from the native boot payload before the first route mounts
 * (#2609). It is memory only, never a snapshot or durable write; the first
 * paint reports the `bootstrap` tier and the normal revalidation replaces it.
 */
export function writeBootEntry<T>(
  identity: LocalIdentity,
  key: string,
  version: number,
  entry: CachedEntry<T>
): void {
  const group = groupKey(identity, key);
  entries.set(group, { ...entry, version });
  bootRows.add(group);
  notify();
}

/** Which fast tier supplied the row, so diagnostics can tell the boot payload apart. */
export function readMemoryEntryTier(
  identity: LocalIdentity,
  key: string,
  version: number
): MemoryEntryTier | null {
  const group = groupKey(identity, key);
  const row = entries.get(group);
  if (!row || row.version !== version) return null;
  return bootRows.has(group) ? 'bootstrap' : 'memory';
}

export function removeMemoryEntry(identity: LocalIdentity, key: string): void {
  const group = groupKey(identity, key);
  bootRows.delete(group);
  if (entries.delete(group)) notify();
}

/** The current revision, for `useSyncExternalStore` to compare. */
export function getMemoryRevision(): number {
  return revision;
}

export function subscribeToMemoryCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * A counter bumped whenever an identity is purged, so an in-flight read that
 * started before the sign-out cannot paint the account back into the cache.
 */
export function getMemoryPurgeEpoch(): number {
  return purgeEpoch;
}

/** Forgets one identity's in-memory entries: the sign-out and cross-tab purge. */
export function clearMemoryIdentity(identity: LocalIdentity): void {
  const prefix = `${identity}\u0000`;
  let changed = false;
  for (const key of [...entries.keys()]) {
    if (key.startsWith(prefix)) {
      entries.delete(key);
      bootRows.delete(key);
      changed = true;
    }
  }
  purgeEpoch += 1;
  if (changed) notify();
}

/** Forgets every in-memory entry. The sign-out purge and tests use it. */
export function clearMemoryCache(): void {
  purgeEpoch += 1;
  if (entries.size === 0) return;
  entries.clear();
  bootRows.clear();
  notify();
}
