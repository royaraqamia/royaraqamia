import { isBundledRuntime } from '@/frontend/shared/native-auth';
import {
  callSensitiveCacheOn,
  sensitiveCacheBridge,
  type SensitiveReadCacheBridge,
} from './native-cache';

/**
 * The one-time purge of the bundle WebView's legacy plaintext read cache
 * (ADR-0285, #2584).
 *
 * Before this change `useCachedRead` put every durable entry, including a
 * `sensitive: true` one, in the plaintext `readcache__<identity>` IndexedDB
 * databases on `https://localhost`. The rows carry no `sensitive` marker, so
 * an upgrade cannot tell which to seal: the first launch of a bridge-capable
 * bundle deletes every `readcache__*` database at the bundle origin and starts
 * the native store empty. The cache is disposable and refills from the server.
 *
 * The purge's state is the shell's, recorded through `RoyShellReadCache`, not
 * a page-local flag: a partial or blocked deletion is persisted as failed,
 * retried on the next launch and shown in diagnostics. A done state is final.
 */

export type ReadCachePurgeStatus = 'pending' | 'done' | 'failed';

export interface ReadCachePurgeState {
  status: ReadCachePurgeStatus;
  attempts: number;
  error: string | null;
  completedAt: number | null;
}

export const EMPTY_READ_CACHE_PURGE_STATE: ReadCachePurgeState = {
  status: 'pending',
  attempts: 0,
  error: null,
  completedAt: null,
};

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function parseReadCachePurgeState(raw: string | null | undefined): ReadCachePurgeState {
  if (!raw) return { ...EMPTY_READ_CACHE_PURGE_STATE };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { ...EMPTY_READ_CACHE_PURGE_STATE };
    const value = parsed as Record<string, unknown>;
    const status =
      value.status === 'done' || value.status === 'failed' || value.status === 'pending'
        ? value.status
        : 'pending';
    return {
      status,
      attempts: nonNegative(value.attempts),
      error: typeof value.error === 'string' && value.error.trim() !== '' ? value.error : null,
      completedAt:
        typeof value.completedAt === 'number' && Number.isFinite(value.completedAt)
          ? value.completedAt
          : null,
    };
  } catch {
    return { ...EMPTY_READ_CACHE_PURGE_STATE };
  }
}

function bridgeState(bridge: SensitiveReadCacheBridge): ReadCachePurgeState {
  if (typeof bridge.purgeStatus !== 'function') {
    return { ...EMPTY_READ_CACHE_PURGE_STATE };
  }
  try {
    return parseReadCachePurgeState(bridge.purgeStatus());
  } catch {
    return { ...EMPTY_READ_CACHE_PURGE_STATE };
  }
}

/** Whether this launch is a bridge-capable bundle that still owes the purge. */
export function legacyReadCachePurgeNeeded(): boolean {
  if (!isBundledRuntime()) return false;
  const bridge = sensitiveCacheBridge();
  if (typeof bridge?.call !== 'function') return false;
  return bridgeState(bridge).status !== 'done';
}

export interface LegacyPurgeDeps {
  bridge?: SensitiveReadCacheBridge;
  factory?: IDBFactory;
  isBundled?: boolean;
}

interface DatabaseEnumerator {
  databases?: () => Promise<Array<{ name?: string }>>;
}

const LEGACY_PREFIX = 'readcache__';

function databaseNames(factory: IDBFactory): Promise<string[]> {
  const enumerator = factory as IDBFactory & DatabaseEnumerator;
  if (typeof enumerator.databases !== 'function') {
    return Promise.reject(new Error('indexedDB.databases() is unavailable'));
  }
  return enumerator.databases
    .call(factory)
    .then((rows) =>
      rows.map((row) => row.name).filter((name): name is string => typeof name === 'string')
    );
}

function deleteDatabase(factory: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`cannot delete ${name}`));
    request.onblocked = () => reject(new Error(`${name} is open in another tab or window`));
  });
}

async function record(
  bridge: SensitiveReadCacheBridge,
  ok: boolean,
  previous: ReadCachePurgeState,
  error: string | null
): Promise<ReadCachePurgeState> {
  const result = await callSensitiveCacheOn(bridge, 'recordPurge', {
    ok,
    ...(error === null ? {} : { error: error.slice(0, 200) }),
  });
  if (result.ok === true) {
    const parsed = result.state;
    if (typeof parsed === 'object' && parsed !== null) {
      return parseReadCachePurgeState(JSON.stringify(parsed));
    }
  }
  return {
    status: 'failed',
    attempts: previous.attempts + 1,
    error: ok ? 'the shell did not record the purge state' : (error ?? 'failed'),
    completedAt: previous.completedAt,
  };
}

/**
 * Deletes every legacy `readcache__*` database at the bundle origin and empties
 * the native sensitive store. Resolves with the state the shell recorded; never
 * rejects, so the boot can always continue to paint from the network.
 */
export async function runLegacyReadCachePurge(
  deps: LegacyPurgeDeps = {}
): Promise<ReadCachePurgeState> {
  const bundled = deps.isBundled ?? isBundledRuntime();
  const bridge = deps.bridge ?? sensitiveCacheBridge();
  if (!bundled || typeof bridge?.call !== 'function') {
    return { ...EMPTY_READ_CACHE_PURGE_STATE };
  }
  const state = bridgeState(bridge);
  if (state.status === 'done') return state;

  const { factory = globalThis.indexedDB } = deps;
  let error: string | null = null;
  try {
    if (!factory) throw new Error('indexedDB is unavailable');
    const names = (await databaseNames(factory)).filter((name) => name.startsWith(LEGACY_PREFIX));
    for (const name of names) await deleteDatabase(factory, name);
    const remaining = (await databaseNames(factory)).filter((name) =>
      name.startsWith(LEGACY_PREFIX)
    );
    if (remaining.length > 0)
      throw new Error(`${remaining.length} legacy read cache databases remain`);
    const cleared = await callSensitiveCacheOn(bridge, 'clearAll', {});
    if (cleared.ok !== true) throw new Error('the native sensitive store could not be cleared');
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }

  return record(bridge, error === null, state, error);
}
