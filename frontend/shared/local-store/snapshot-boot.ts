import { isBundledRuntime } from '@/frontend/shared/native-auth';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { localStoreName, type LocalIdentity } from '@/frontend/shared/local-store/identity';

/**
 * Native persistence for a Local Store's last painted screen (#2609, #2620).
 *
 * The route snapshot (#495) is what lets a product screen paint rows in its
 * first frame. On the web it lives in `localStorage`; a bridge-capable bundled
 * shell keeps identity-scoped snapshots in the unified encrypted Local Store
 * (its own `snapshots__<identity>` partition, not the sensitive-read cache), and
 * hydrates the synchronous snapshot map from that partition before the root
 * mounts. The public scope stays in `localStorage` because it is not
 * identity-scoped and survives sign-out.
 */

const SNAPSHOT_PRODUCT = 'snapshots';
const SNAPSHOT_STORE = 'snapshots';
const MAX_ROUTE_LENGTH = 240;

interface SnapshotEnvelope {
  v: number;
  route: string;
  data: unknown;
}

interface NativeSnapshotRow extends SnapshotEnvelope {
  updatedAt: number;
}

const entries = new Map<string, SnapshotEnvelope>();
const adapters = new Map<LocalIdentity, Promise<LocalStoreAdapter | null>>();

function mapKey(scope: LocalIdentity, route: string): string {
  return `${scope}\u0000${route}`;
}

function hasLocalStoreBridge(): boolean {
  const bridge = (globalThis as { RoyShellLocalStore?: { call?: unknown } }).RoyShellLocalStore;
  return typeof bridge === 'object' && bridge !== null && typeof bridge.call === 'function';
}

/** Whether identity-scoped snapshots belong in the unified native encrypted store. */
export function usesNativeSnapshotTier(scope: string): scope is LocalIdentity {
  return scope !== 'public' && isBundledRuntime() && hasLocalStoreBridge();
}

function isEnvelope(value: unknown): value is SnapshotEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.v === 'number' &&
    Number.isInteger(row.v) &&
    row.v >= 1 &&
    typeof row.route === 'string' &&
    row.route.length > 0 &&
    row.route.length <= MAX_ROUTE_LENGTH
  );
}

function snapshotAdapter(identity: LocalIdentity): Promise<LocalStoreAdapter | null> {
  const existing = adapters.get(identity);
  if (existing) return existing;
  const opening = import('@/frontend/shared/local-store/native-adapter')
    .then(({ openShellNativeLocalStoreAdapter }) =>
      openShellNativeLocalStoreAdapter({
        name: localStoreName(SNAPSHOT_PRODUCT, identity),
        stores: { [SNAPSHOT_STORE]: 'route' },
      })
    )
    .catch(() => null)
    .then((adapter) => {
      if (!adapter) adapters.delete(identity);
      return adapter;
    });
  adapters.set(identity, opening);
  return opening;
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
 * unified Local Store. The native write is bookkeeping behind the frame; a
 * refusal leaves the in-memory copy for this process and the next write tries
 * again.
 */
export function writeNativeSnapshot(
  scope: LocalIdentity,
  route: string,
  data: unknown,
  version: number
): void {
  const envelope: SnapshotEnvelope = { v: version, route, data };
  entries.set(mapKey(scope, route), envelope);
  if (route.length > MAX_ROUTE_LENGTH) return;
  const row: NativeSnapshotRow = { ...envelope, updatedAt: Date.now() };
  void snapshotAdapter(scope)
    .then(async (adapter) => {
      if (!adapter) return;
      await adapter.commitChanges([{ store: SNAPSHOT_STORE, put: row }]);
    })
    .catch(() => undefined);
}

/** Forgets one route's native snapshot and removes its sealed row. */
export function removeNativeSnapshot(scope: LocalIdentity, route: string): void {
  entries.delete(mapKey(scope, route));
  if (route.length > MAX_ROUTE_LENGTH) return;
  void snapshotAdapter(scope)
    .then(async (adapter) => {
      if (!adapter) return;
      await adapter.commitChanges([{ store: SNAPSHOT_STORE, delete: route }]);
    })
    .catch(() => undefined);
}

/**
 * Reads the identity's snapshot partition from the unified native store into
 * the synchronous map. Called before the root mounts on a cold start.
 */
export async function hydrateNativeSnapshots(scope: LocalIdentity): Promise<number> {
  if (!usesNativeSnapshotTier(scope)) return 0;
  const adapter = await snapshotAdapter(scope);
  if (!adapter) return 0;
  const rows = await adapter.readAll<NativeSnapshotRow>(SNAPSHOT_STORE);
  let applied = 0;
  for (const row of rows) {
    if (!isEnvelope(row)) continue;
    entries.set(mapKey(scope, row.route), { v: row.v, route: row.route, data: row.data });
    applied += 1;
  }
  return applied;
}

/** Drops every in-memory snapshot row (sign-out, clear, tests). */
export function forgetNativeSnapshots(): void {
  for (const key of [...entries.keys()]) {
    const [scope, route] = key.split('\u0000');
    entries.delete(key);
    if (scope && route && route.length <= MAX_ROUTE_LENGTH) {
      const identity = scope as LocalIdentity;
      void snapshotAdapter(identity)
        .then(async (adapter) => {
          if (!adapter) return;
          await adapter.commitChanges([{ store: SNAPSHOT_STORE, delete: route }]);
        })
        .catch(() => undefined);
    }
  }
  for (const [identity, opening] of adapters) {
    adapters.delete(identity);
    void opening.then((adapter) => adapter?.close()).catch(() => undefined);
  }
}
