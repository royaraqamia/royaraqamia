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
interface MemoryRow<T> extends CachedEntry<T> {
  version: number;
}

const entries = new Map<string, MemoryRow<unknown>>();
const listeners = new Set<() => void>();
let revision = 0;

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
  entries.set(groupKey(identity, key), { ...entry, version });
  notify();
}

export function removeMemoryEntry(identity: LocalIdentity, key: string): void {
  if (entries.delete(groupKey(identity, key))) notify();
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

/** Forgets every in-memory entry. The sign-out purge and tests use it. */
export function clearMemoryCache(): void {
  if (entries.size === 0) return;
  entries.clear();
  notify();
}
