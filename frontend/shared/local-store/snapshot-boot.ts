import { isBundledRuntime } from '@/frontend/shared/native-auth';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import {
  callSensitiveCache,
  hasSensitiveCacheBridge,
} from '@/frontend/state/cached-read/native-cache';

/**
 * Native persistence for a Local Store's last painted screen (#2609).
 *
 * The route snapshot (#495) is what lets a product screen paint rows in its
 * first frame. On the web it lives in `localStorage`; a bridge-capable bundled
 * shell keeps identity-scoped snapshots in the same Keystore-backed store as
 * sensitive reads instead, so the bounded boot payload can seed the snapshot
 * map synchronously before the root mounts without a plaintext web copy. The
 * public scope stays in `localStorage` because it is not identity-scoped and
 * survives sign-out.
 *
 * The in-memory map is the synchronous read path: boot seeds it from the
 * verified native payload, and every write updates it in the same tick while
 * the sealed store is updated asynchronously behind it.
 */

export const NATIVE_SNAPSHOT_KEY_PREFIX = 'ls-snapshot:';

interface SnapshotEnvelope {
  v: number;
  route: string;
  data: unknown;
}

const entries = new Map<string, SnapshotEnvelope>();

function mapKey(scope: LocalIdentity, route: string): string {
  return `${scope}\u0000${route}`;
}

function nativeKey(route: string): string {
  return `${NATIVE_SNAPSHOT_KEY_PREFIX}${route}`;
}

/** Whether identity-scoped snapshots belong in the shell's native sealed store. */
export function usesNativeSnapshotTier(scope: string): scope is LocalIdentity {
  return scope !== 'public' && isBundledRuntime() && hasSensitiveCacheBridge();
}

function isEnvelope(value: unknown): value is SnapshotEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.v === 'number' &&
    Number.isInteger(row.v) &&
    row.v >= 1 &&
    typeof row.route === 'string' &&
    row.route.length > 0
  );
}

/** The synchronous boot-seeded / live-written snapshot for a route, or null. */
export function readNativeSnapshot<T>(
  scope: LocalIdentity,
  route: string,
  version: number
): T | null {
  const envelope = entries.get(mapKey(scope, route));
  if (!envelope || envelope.v !== version || envelope.route !== route) return null;
  return envelope.data as T;
}

/**
 * Updates the synchronous snapshot map and seals the same envelope in the
 * native store. The native write is bookkeeping behind the frame; a refusal
 * leaves the in-memory copy for this process and the next write tries again.
 */
export function writeNativeSnapshot(
  scope: LocalIdentity,
  route: string,
  data: unknown,
  version: number
): void {
  const envelope: SnapshotEnvelope = { v: version, route, data };
  entries.set(mapKey(scope, route), envelope);
  const key = nativeKey(route);
  if (key.length > 240) return;
  void callSensitiveCache('store', {
    identity: scope,
    key,
    version: 1,
    updatedAt: Date.now(),
    data: JSON.stringify(envelope),
  }).catch(() => undefined);
}

/** Forgets one route's native snapshot and removes its sealed row. */
export function removeNativeSnapshot(scope: LocalIdentity, route: string): void {
  entries.delete(mapKey(scope, route));
  const key = nativeKey(route);
  if (key.length > 240) return;
  void callSensitiveCache('remove', { identity: scope, key }).catch(() => undefined);
}

/** Seeds one verified boot-payload entry into the synchronous snapshot map. */
export function seedNativeSnapshot(identity: LocalIdentity, key: string, value: unknown): boolean {
  if (!key.startsWith(NATIVE_SNAPSHOT_KEY_PREFIX)) return false;
  const route = key.slice(NATIVE_SNAPSHOT_KEY_PREFIX.length);
  if (!route || route.length > 240) return false;
  if (!isEnvelope(value)) return false;
  if (value.route !== route) return false;
  entries.set(mapKey(identity, route), { v: value.v, route, data: value.data });
  return true;
}

/** Drops every in-memory snapshot row (sign-out, clear, tests). */
export function forgetNativeSnapshots(): void {
  for (const key of [...entries.keys()]) {
    const [scope, route] = key.split('\u0000');
    entries.delete(key);
    if (scope && route) {
      const native = nativeKey(route);
      if (native.length <= 240) {
        void callSensitiveCache('remove', { identity: scope, key: native }).catch(() => undefined);
      }
    }
  }
}
