import { isBundledRuntime } from '@/frontend/shared/native-auth';
import { GUEST_IDENTITY, type LocalIdentity } from '@/frontend/shared/local-store/identity';
import { seedNativeSnapshot } from '@/frontend/shared/local-store/snapshot-boot';
import { writeBootEntry } from './memory';
import {
  callSensitiveCache,
  hasSensitiveCacheBridge,
  parseSensitiveCacheResult,
} from './native-cache';

/**
 * The bundled shell's cold-start first-paint payload (#2609).
 *
 * Native builds one bounded, schema-versioned payload from the same sealed
 * store a `sensitive: true` read uses, scoped to the current identity, and the
 * shell asks for it before the first route mounts. The payload is copied into
 * the in-memory tier only: it never touches `localStorage` or IndexedDB, keeps
 * each row's original `updatedAt` so the stale marker is unchanged, and is
 * dropped with the identity's memory rows on sign-out. A write, payment,
 * unlock or destructive action still revalidates from the server (ADR-0031).
 */

export const BOOT_PAYLOAD_SCHEMA = 1;
export const BOOT_PAYLOAD_MAX_ENTRIES = 24;
export const BOOT_PAYLOAD_MAX_BYTES = 384 * 1024;

export interface BootPayloadEntry {
  key: string;
  version: number;
  data: string;
  updatedAt: number;
}

export interface BootPayload {
  schema: number;
  identity: string;
  generatedAt: number;
  entries: BootPayloadEntry[];
}

interface BootGlobal {
  __royaReadCacheBoot?: unknown;
}

const REQUEST_TIMEOUT_MS = 750;

function validIdentity(value: unknown): value is LocalIdentity {
  return (
    value === GUEST_IDENTITY ||
    (typeof value === 'string' &&
      value.startsWith('user:') &&
      value.length > 'user:'.length &&
      value.length <= 160 &&
      [...value].every((char) => {
        const code = char.codePointAt(0) ?? 0;
        return code > 0x20 && code !== 0x7f;
      }))
  );
}

function validKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 240 &&
    [...value].every((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
  );
}

function textBytes(value: string): number {
  try {
    return new TextEncoder().encode(value).length;
  } catch {
    return value.length;
  }
}

/**
 * Validates an untrusted native payload: schema, identity shape, entry count,
 * key/version/stamp shapes and the byte ceiling. A corrupt payload is no
 * payload, never a throw into first paint.
 */
export function parseBootPayload(raw: unknown): BootPayload | null {
  const value: unknown = typeof raw === 'string' ? safeJson(raw) : raw;
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.schema !== BOOT_PAYLOAD_SCHEMA) return null;
  if (!validIdentity(record.identity)) return null;
  if (typeof record.generatedAt !== 'number' || !Number.isFinite(record.generatedAt)) return null;
  if (!Array.isArray(record.entries)) return null;
  if (record.entries.length > BOOT_PAYLOAD_MAX_ENTRIES) return null;

  const entries: BootPayloadEntry[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const candidate of record.entries) {
    if (typeof candidate !== 'object' || candidate === null) return null;
    const row = candidate as Record<string, unknown>;
    if (!validKey(row.key)) return null;
    if (typeof row.version !== 'number' || !Number.isInteger(row.version) || row.version < 1) {
      return null;
    }
    if (typeof row.data !== 'string') return null;
    if (typeof row.updatedAt !== 'number' || !Number.isFinite(row.updatedAt) || row.updatedAt < 0) {
      return null;
    }
    const size = textBytes(row.data);
    if (size > BOOT_PAYLOAD_MAX_BYTES) return null;
    bytes += size;
    if (bytes > BOOT_PAYLOAD_MAX_BYTES) return null;
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    entries.push({
      key: row.key,
      version: row.version,
      data: row.data,
      updatedAt: row.updatedAt,
    });
  }
  return {
    schema: BOOT_PAYLOAD_SCHEMA,
    identity: record.identity,
    generatedAt: record.generatedAt,
    entries,
  };
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Applies a validated payload for [identity] to the in-memory tier. */
export function seedBootPayload(identity: LocalIdentity, payload: BootPayload): number {
  if (payload.identity !== identity) return 0;
  let applied = 0;
  for (const entry of payload.entries) {
    let data: unknown;
    try {
      data = JSON.parse(entry.data);
    } catch {
      continue;
    }
    if (data === undefined) continue;
    if (entry.key.startsWith('ls-snapshot:')) {
      if (entry.version === 1 && seedNativeSnapshot(identity, entry.key, data)) applied += 1;
      continue;
    }
    writeBootEntry(identity, entry.key, entry.version, { data, updatedAt: entry.updatedAt });
    applied += 1;
  }
  return applied;
}

function takeInjectedPayload(): unknown {
  const holder = globalThis as BootGlobal;
  const raw = holder.__royaReadCacheBoot;
  if (raw === undefined) return undefined;
  try {
    Reflect.deleteProperty(holder, '__royaReadCacheBoot');
  } catch {
    holder.__royaReadCacheBoot = undefined;
  }
  return raw;
}

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  if (typeof setTimeout !== 'function') return promise;
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, REQUEST_TIMEOUT_MS);
    void promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      }
    );
  });
}

/**
 * Loads the native boot payload before the first route mounts. Returns `null`
 * when this document is not a bridge-capable bundled shell (the web, a test,
 * an older shell), so the caller can keep its synchronous boot path; otherwise
 * it resolves to the number of entries seeded and never rejects.
 */
export function primeBootPayload(identity: LocalIdentity = GUEST_IDENTITY): Promise<number> | null {
  const injected = takeInjectedPayload();
  if (injected !== undefined) {
    const payload = parseBootPayload(injected);
    return Promise.resolve(payload ? seedBootPayload(identity, payload) : 0);
  }
  if (!isBundledRuntime() || !hasSensitiveCacheBridge()) return null;

  const request = callSensitiveCache('bootPayload', { identity })
    .then((result) => {
      if (result.ok !== true) return 0;
      const payload = parseBootPayload(result.payload);
      return payload ? seedBootPayload(identity, payload) : 0;
    })
    .catch(() => 0);
  return withTimeout(request, 0);
}

/** Test hook: asks the bridge for a payload but leaves seeding to the caller. */
export async function requestBootPayload(identity: LocalIdentity): Promise<BootPayload | null> {
  const result = await callSensitiveCache('bootPayload', { identity });
  if (result.ok !== true) return null;
  const payload = parseBootPayload(result.payload);
  return payload && payload.identity === identity ? payload : null;
}

/** Exposed for tests that want a raw result without the memory tier. */
export function parseBootPayloadResult(raw: string): BootPayload | null {
  const parsed = parseSensitiveCacheResult(raw);
  if (parsed.ok !== true) return null;
  return parseBootPayload(parsed.payload);
}
