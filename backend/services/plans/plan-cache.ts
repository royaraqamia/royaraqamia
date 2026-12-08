import type { PlanCaps, UsageState } from '@/shared/contracts/plans';

/**
 * The plan counters, kept for five minutes per account on this instance.
 *
 * `get_usage_counters` is the app's most expensive per-page read: ~15 ms of
 * Postgres and ten times the buffer traffic of an ordinary row read, and the
 * shell asked for it twice on every page life (the caps body and the counters
 * body each resolve the same state). The number it returns changes at most once
 * a day, so a page that reloads inside five minutes is asking a question the
 * last answer still holds.
 *
 * This is the server's memory, not a second authority: the create-time checks
 * and the 402 refusals all run in Postgres, and a page that wants today's number
 * this second asks with `fresh` and skips the cache. A serverless instance that
 * has never seen the account simply misses, which is the same read as before.
 */

const TTL_MS = 5 * 60 * 1000;

/** Enough for a burst of members without letting an instance grow unbounded. */
const MAX_ENTRIES = 500;

interface Entry<T> {
  value: T;
  expiresAt: number;
}

const states = new Map<string, Entry<UsageState>>();
const caps = new Map<string, Entry<PlanCaps>>();

function read<T>(store: Map<string, Entry<T>>, userId: string): T | null {
  const entry = store.get(userId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(userId);
    return null;
  }
  return entry.value;
}

function write<T>(store: Map<string, Entry<T>>, userId: string, value: T): void {
  if (!store.has(userId) && store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next();
    if (!oldest.done) store.delete(oldest.value);
  }
  store.set(userId, { value, expiresAt: Date.now() + TTL_MS });
}

export function readCachedUsageState(userId: string): UsageState | null {
  return read(states, userId);
}

export function writeCachedUsageState(userId: string, state: UsageState): void {
  write(states, userId, state);
}

export function readCachedCaps(userId: string): PlanCaps | null {
  return read(caps, userId);
}

export function writeCachedCaps(userId: string, value: PlanCaps): void {
  write(caps, userId, value);
}

/** Test seam: an instance's cache starts empty, and a test needs the same. */
export function clearPlanCache(): void {
  states.clear();
  caps.clear();
}
