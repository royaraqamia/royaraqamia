import { isBundledRuntime } from '@/frontend/shared/native-auth';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { CachedEntry } from './types';

/**
 * The bundled shell's Keystore-backed durable tier for sensitive reads
 * (ADR-0285, #2584).
 *
 * The document reaches it through `window.RoyShellReadCache`, a plain
 * `addJavascriptInterface` bridge with the same asynchronous
 * `call(id, method, payload)` shape as `RoyShellAuth`: the shell answers through
 * `window.__royaReadCacheCallback(id, resultJson)` once the native store and
 * Keystore have finished, so the WebView bridge thread never blocks on crypto
 * or SQLite. The bridge exists only in a bridge-capable shell at the bundled
 * origin; a browser, the remote origin and an older shell without the bridge
 * fall back to the web's IndexedDB tier exactly as before.
 *
 * A bridge that is present is authoritative: a refused seal or an unreadable
 * blob is a cache miss, never a reason to write a plaintext copy to IndexedDB.
 */

export interface SensitiveReadCacheBridge {
  call?: (id: string, method: string, payload: string) => void;
  /** Synchronous status used before first paint; optional on older stubs. */
  purgeStatus?: () => string;
}

export interface NativeCacheUsage {
  count: number;
  bytes: number;
}

interface NativeCallbackHolder {
  __royaReadCacheCallback?: (id: string, raw: string) => void;
}

interface RawResult {
  ok?: unknown;
  reason?: unknown;
  message?: unknown;
  stored?: unknown;
  entry?: unknown;
  dropped?: unknown;
  count?: unknown;
  bytes?: unknown;
  usage?: unknown;
  state?: unknown;
  payload?: unknown;
}

const pending = new Map<string, (raw: string) => void>();
let sequence = 0;

export function sensitiveCacheBridge(): SensitiveReadCacheBridge | undefined {
  const candidate = (globalThis as { RoyShellReadCache?: SensitiveReadCacheBridge })
    .RoyShellReadCache;
  return typeof candidate === 'object' && candidate !== null ? candidate : undefined;
}

/** Whether the durable tier for sensitive reads is the shell's native store. */
export function hasSensitiveCacheBridge(): boolean {
  return typeof sensitiveCacheBridge()?.call === 'function';
}

/** Whether this document can reach the bridge-capable shell's native store. */
export function hasNativeSensitiveCache(): boolean {
  return isBundledRuntime() && hasSensitiveCacheBridge();
}

/**
 * Whether a read's durable copy belongs in the native sensitive store. This is
 * true only for `sensitive: true` on the bundled origin with the bridge present;
 * everything else — the web, non-sensitive reads, and an older bundled shell
 * without the bridge — keeps the existing IndexedDB path.
 */
export function usesNativeSensitiveTier(sensitive: boolean | undefined): boolean {
  return sensitive === true && hasNativeSensitiveCache();
}

function installCallback(): void {
  const holder = globalThis as NativeCallbackHolder;
  if (typeof holder.__royaReadCacheCallback === 'function') return;
  holder.__royaReadCacheCallback = (id: string, raw: string) => {
    const resolve = pending.get(id);
    if (!resolve) return;
    pending.delete(id);
    resolve(typeof raw === 'string' ? raw : '');
  };
}

interface ParsedResult extends RawResult {}

export function parseSensitiveCacheResult(raw: string): ParsedResult {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) return parsed as RawResult;
  } catch {
    // A malformed native answer is a refused operation, never a throw into paint.
  }
  return { ok: false, reason: 'failed' };
}

export function callSensitiveCacheOn(
  bridge: SensitiveReadCacheBridge | undefined,
  method: string,
  payload: Record<string, unknown>
): Promise<ParsedResult> {
  if (typeof bridge?.call !== 'function') {
    return Promise.resolve({ ok: false, reason: 'unavailable' });
  }
  installCallback();
  const id = `roya-read-cache-${++sequence}`;
  return new Promise<ParsedResult>((resolve) => {
    pending.set(id, (raw) => resolve(parseSensitiveCacheResult(raw)));
    try {
      bridge.call?.(id, method, JSON.stringify(payload));
    } catch {
      pending.delete(id);
      resolve({ ok: false, reason: 'failed' });
    }
  });
}

export async function callSensitiveCache(
  method: string,
  payload: Record<string, unknown>
): Promise<ParsedResult> {
  if (!isBundledRuntime()) return { ok: false, reason: 'unavailable' };
  return callSensitiveCacheOn(sensitiveCacheBridge(), method, payload);
}

function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
}

export async function nativeReadSensitiveEntry<T>(
  identity: LocalIdentity,
  key: string,
  version: number,
  maxAgeMs: number
): Promise<CachedEntry<T> | null> {
  const result = await callSensitiveCache('read', {
    identity,
    key,
    version,
    maxAgeMs: finiteOrNull(maxAgeMs),
  });
  if (result.ok !== true) return null;
  const rawEntry = result.entry;
  if (typeof rawEntry !== 'object' || rawEntry === null) return null;
  const entry = rawEntry as { data?: unknown; updatedAt?: unknown };
  if (typeof entry.updatedAt !== 'number' || !Number.isFinite(entry.updatedAt)) return null;
  try {
    const data: unknown = typeof entry.data === 'string' ? JSON.parse(entry.data) : entry.data;
    if (data === undefined) return null;
    return { data: data as T, updatedAt: entry.updatedAt };
  } catch {
    return null;
  }
}

export async function nativeWriteSensitiveEntry<T>(
  identity: LocalIdentity,
  key: string,
  version: number,
  entry: CachedEntry<T>
): Promise<boolean> {
  let data: string;
  try {
    const serialized = JSON.stringify(entry.data);
    if (typeof serialized !== 'string') return false;
    data = serialized;
  } catch {
    return false;
  }
  const result = await callSensitiveCache('store', {
    identity,
    key,
    version,
    updatedAt: entry.updatedAt,
    data,
  });
  return result.ok === true && result.stored === true;
}

export async function nativeRemoveSensitiveEntry(
  identity: LocalIdentity,
  key: string
): Promise<void> {
  await callSensitiveCache('remove', { identity, key });
}

export async function nativeClearSensitiveIdentity(identity: LocalIdentity): Promise<void> {
  await callSensitiveCache('clearIdentity', { identity });
}

export async function nativeClearAllSensitive(): Promise<void> {
  await callSensitiveCache('clearAll', {});
}

export async function nativePruneSensitiveEntries(
  identity: LocalIdentity,
  options: { maxAgeMs: number; keep: readonly string[]; now: number }
): Promise<number> {
  const result = await callSensitiveCache('prune', {
    identity,
    maxAgeMs: finiteOrNull(options.maxAgeMs),
    keep: options.keep,
    now: options.now,
  });
  if (result.ok !== true) return 0;
  return typeof result.dropped === 'number' && Number.isFinite(result.dropped)
    ? Math.max(0, Math.round(result.dropped))
    : 0;
}

export async function nativeSensitiveUsage(
  identity: LocalIdentity
): Promise<NativeCacheUsage | null> {
  const result = await callSensitiveCache('usage', { identity });
  if (result.ok !== true) return null;
  const row =
    typeof result.usage === 'object' && result.usage !== null
      ? (result.usage as { count?: unknown; bytes?: unknown })
      : result;
  const count =
    typeof row.count === 'number' && Number.isFinite(row.count) ? Math.max(0, row.count) : 0;
  const bytes =
    typeof row.bytes === 'number' && Number.isFinite(row.bytes) ? Math.max(0, row.bytes) : 0;
  return { count: Math.round(count), bytes: Math.round(bytes) };
}
