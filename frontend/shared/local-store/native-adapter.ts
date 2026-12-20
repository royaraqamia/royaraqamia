import { isBundledRuntime } from '@/frontend/shared/native-auth';
import type {
  CommitChangesOptions,
  LocalStoreAdapter,
  LocalStoreKey,
  RecordChange,
} from '@/frontend/shared/local-store/adapter';
import type { NewOutboxEntry, OutboxEntry, OutboxPage } from '@/frontend/shared/local-store/outbox';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';

/**
 * The native encrypted adapter skeleton (#2620).
 *
 * The seam is the narrow asynchronous bridge every operation crosses; the
 * bundled shell installs a bridge backed by the Keystore-keyed native database,
 * and no product store changes when it does. Until that bridge is selected, the
 * web origin keeps `indexeddb-adapter.ts` and older shells without a bridge keep
 * their existing path.
 *
 * Nothing here calls a synchronous bridge method: the main thread only awaits
 * promises, matching the no-blocking-JS-bridge rule in #2620.
 */
export interface NativeLocalStoreOpenRequest {
  /** Identity-scoped database name, e.g. `notes__user:<id>`. */
  name: string;
  /** Object store name -> key path, for portions of the schema the bridge needs. */
  stores?: Readonly<Record<string, string>>;
}

export interface NativeLocalStoreBridge {
  open(request: NativeLocalStoreOpenRequest): Promise<void>;
  close(request: { name: string }): Promise<void>;
  readAll(request: { name: string; store: string }): Promise<unknown[]>;
  getOne(request: { name: string; store: string; key: LocalStoreKey }): Promise<unknown | null>;
  commitChanges(request: {
    name: string;
    changes: readonly RecordChange[];
    intent?: NewOutboxEntry;
    replaceOutboxTypes?: readonly string[];
  }): Promise<boolean>;
  delete(request: {
    name: string;
    store: string;
    keys: readonly LocalStoreKey[];
  }): Promise<boolean>;
  clear(request: { name: string; stores: readonly string[] }): Promise<boolean>;
  getOutbox(request: { name: string; page?: OutboxPage }): Promise<OutboxEntry[]>;
  getOutboxEntry(request: { name: string; seq: number }): Promise<OutboxEntry | null>;
  putOutboxEntries(request: { name: string; entries: readonly OutboxEntry[] }): Promise<boolean>;
  deleteOutboxEntries(request: { name: string; seqs: readonly number[] }): Promise<boolean>;
}

/** The callback bridge the Android shell exposes as `window.RoyShellLocalStore`. */
export interface ShellLocalStoreBridge {
  call?: (id: string, method: string, payload: string) => void;
}

interface NativeCallbackHolder {
  __royaLocalStoreCallback?: (id: string, raw: string) => void;
}

interface RawNativeResult {
  ok?: unknown;
  reason?: unknown;
  rows?: unknown;
  row?: unknown;
  committed?: unknown;
  deleted?: unknown;
  cleared?: unknown;
  entries?: unknown;
  entry?: unknown;
  stored?: unknown;
  removed?: unknown;
}

/**
 * JSON cannot carry a `Blob`, so a row crossing the shell bridge replaces one
 * with this tagged object and the receiving side turns it back into a `Blob`.
 * The tag is inside the sealed payload the native store keeps, so bytes stay
 * encrypted at rest along with the rest of the record.
 */
const BLOB_TAG = '__royaLocalStoreBlob';
interface EncodedBlob {
  [BLOB_TAG]: 1;
  type: string;
  base64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return buffer;
}

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('blob read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

function isBlob(value: unknown): value is Blob {
  if (value === null || typeof value !== 'object') return false;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return true;
  return Object.prototype.toString.call(value) === '[object Blob]';
}

async function encodeBlobs(value: unknown): Promise<unknown> {
  if (isBlob(value)) {
    const encoded: EncodedBlob = {
      [BLOB_TAG]: 1,
      type: value.type,
      base64: bytesToBase64(await blobToBytes(value)),
    };
    return encoded;
  }
  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => encodeBlobs(item)));
  }
  if (value !== null && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype === Object.prototype || prototype === null) {
      const encoded: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) encoded[key] = await encodeBlobs(item);
      return encoded;
    }
  }
  return value;
}

function decodeBlobs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => decodeBlobs(item));
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (
      record[BLOB_TAG] === 1 &&
      typeof record.type === 'string' &&
      typeof record.base64 === 'string'
    ) {
      return new Blob([base64ToBuffer(record.base64)], { type: record.type });
    }
    const decoded: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(record)) decoded[key] = decodeBlobs(item);
    return decoded;
  }
  return value;
}

async function encodedPayload(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await encodeBlobs(payload)) as Record<string, unknown>;
}

const pending = new Map<string, (raw: string) => void>();
let sequence = 0;

export function shellLocalStoreBridge(): ShellLocalStoreBridge | undefined {
  const candidate = (globalThis as { RoyShellLocalStore?: ShellLocalStoreBridge })
    .RoyShellLocalStore;
  return typeof candidate === 'object' && candidate !== null ? candidate : undefined;
}

/** Whether the bundled shell exposes the encrypted Local Store bridge. */
export function hasNativeLocalStoreBridge(): boolean {
  return isBundledRuntime() && typeof shellLocalStoreBridge()?.call === 'function';
}

function installCallback(): void {
  const holder = globalThis as NativeCallbackHolder;
  if (typeof holder.__royaLocalStoreCallback === 'function') return;
  holder.__royaLocalStoreCallback = (id: string, raw: string) => {
    const resolve = pending.get(id);
    if (!resolve) return;
    pending.delete(id);
    resolve(typeof raw === 'string' ? raw : '');
  };
}

function parseResult(raw: string): RawNativeResult {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) return parsed as RawNativeResult;
  } catch {
    // A malformed native answer is a refused operation, never a throw into paint.
  }
  return { ok: false, reason: 'failed' };
}

function callShellLocalStore(
  bridge: ShellLocalStoreBridge,
  method: string,
  payload: Record<string, unknown>
): Promise<RawNativeResult> {
  if (typeof bridge.call !== 'function')
    return Promise.resolve({ ok: false, reason: 'unavailable' });
  installCallback();
  const id = `roya-local-store-${++sequence}`;
  return new Promise<RawNativeResult>((resolve) => {
    pending.set(id, (raw) => resolve(parseResult(raw)));
    try {
      bridge.call?.(id, method, JSON.stringify(payload));
    } catch {
      pending.delete(id);
      resolve({ ok: false, reason: 'failed' });
    }
  });
}

async function callRequired(
  bridge: ShellLocalStoreBridge,
  method: string,
  payload: Record<string, unknown>
): Promise<RawNativeResult> {
  const result = await callShellLocalStore(bridge, method, payload);
  if (result.ok !== true) throw new Error(`native local store ${method} refused`);
  return result;
}

/** Purges every partition belonging to one identity on the native store. */
export async function clearNativeLocalStoreIdentity(identity: LocalIdentity): Promise<boolean> {
  if (!hasNativeLocalStoreBridge()) return false;
  const bridge = shellLocalStoreBridge();
  if (!bridge) return false;
  const result = await callShellLocalStore(bridge, 'clearIdentity', { identity });
  return result.ok === true;
}

/** Purges every native Local Store partition (a sign-out with no known identity). */
export async function clearNativeLocalStoreAll(): Promise<boolean> {
  if (!hasNativeLocalStoreBridge()) return false;
  const bridge = shellLocalStoreBridge();
  if (!bridge) return false;
  const result = await callShellLocalStore(bridge, 'clearAll', {});
  return result.ok === true;
}

/**
 * Opens the bundled shell's native encrypted partition through the callback
 * bridge. Returns null on the web, in an older shell without the interface, or
 * when the native side refuses the open — the caller keeps its IndexedDB path.
 */
export async function openShellNativeLocalStoreAdapter(
  request: NativeLocalStoreOpenRequest
): Promise<LocalStoreAdapter | null> {
  if (!hasNativeLocalStoreBridge()) return null;
  const shell = shellLocalStoreBridge();
  if (!shell) return null;

  const bridge: NativeLocalStoreBridge = {
    async open(openRequest) {
      await callRequired(shell, 'open', { name: openRequest.name, stores: openRequest.stores });
    },
    async close(closeRequest) {
      await callRequired(shell, 'close', closeRequest).catch(() => undefined);
    },
    async readAll(readRequest) {
      const result = await callRequired(shell, 'readAll', {
        name: readRequest.name,
        store: readRequest.store,
      });
      return Array.isArray(result.rows) ? (decodeBlobs(result.rows) as unknown[]) : [];
    },
    async getOne(oneRequest) {
      const result = await callRequired(shell, 'getOne', {
        name: oneRequest.name,
        store: oneRequest.store,
        key: oneRequest.key,
      });
      return result.row === undefined ? null : decodeBlobs(result.row);
    },
    async commitChanges(commitRequest) {
      const result = await callRequired(
        shell,
        'commitChanges',
        await encodedPayload({
          name: commitRequest.name,
          changes: commitRequest.changes,
          intent: commitRequest.intent,
          replaceOutboxTypes: commitRequest.replaceOutboxTypes,
        })
      );
      return result.committed === true;
    },
    async delete(deleteRequest) {
      const result = await callRequired(shell, 'delete', {
        name: deleteRequest.name,
        store: deleteRequest.store,
        keys: deleteRequest.keys,
      });
      return result.deleted === true;
    },
    async clear(clearRequest) {
      const result = await callRequired(shell, 'clear', {
        name: clearRequest.name,
        stores: clearRequest.stores,
      });
      return result.cleared === true;
    },
    async getOutbox(outboxRequest) {
      const result = await callRequired(shell, 'getOutbox', {
        name: outboxRequest.name,
        page: outboxRequest.page,
      });
      return Array.isArray(result.entries) ? (decodeBlobs(result.entries) as OutboxEntry[]) : [];
    },
    async getOutboxEntry(entryRequest) {
      const result = await callRequired(shell, 'getOutboxEntry', {
        name: entryRequest.name,
        seq: entryRequest.seq,
      });
      return result.entry === undefined ? null : (decodeBlobs(result.entry) as OutboxEntry | null);
    },
    async putOutboxEntries(putRequest) {
      const result = await callRequired(
        shell,
        'putOutboxEntries',
        await encodedPayload({
          name: putRequest.name,
          entries: putRequest.entries,
        })
      );
      return result.stored === true;
    },
    async deleteOutboxEntries(deleteRequest) {
      const result = await callRequired(shell, 'deleteOutboxEntries', {
        name: deleteRequest.name,
        seqs: deleteRequest.seqs,
      });
      return result.removed === true;
    },
  };

  try {
    return await openNativeLocalStoreAdapter(bridge, request);
  } catch {
    return null;
  }
}

/**
 * Opens an identity's native partition and exposes it through the seam.
 *
 * A closed adapter stops forwarding to the bridge, exactly as IndexedDB's
 * closed connection stops touching the database.
 */
export async function openNativeLocalStoreAdapter(
  bridge: NativeLocalStoreBridge,
  options: NativeLocalStoreOpenRequest
): Promise<LocalStoreAdapter> {
  await bridge.open(options);
  let closed = false;
  const name = options.name;

  return {
    name,

    get isClosed(): boolean {
      return closed;
    },

    close(): void {
      if (closed) return;
      closed = true;
      void bridge.close({ name }).catch(() => undefined);
    },

    async readAll<T>(store: string): Promise<T[]> {
      if (closed) return [];
      return (await bridge.readAll({ name, store })) as T[];
    },

    async getOne<T>(store: string, key: LocalStoreKey): Promise<T | null> {
      if (closed) return null;
      return (await bridge.getOne({ name, store, key })) as T | null;
    },

    async commitChanges(changes, intent, options?: CommitChangesOptions): Promise<boolean> {
      if (closed) return false;
      return bridge.commitChanges({
        name,
        changes,
        intent,
        replaceOutboxTypes: options?.replaceOutboxTypes,
      });
    },

    async delete(store: string, keys: readonly LocalStoreKey[]): Promise<boolean> {
      if (closed) return false;
      return bridge.delete({ name, store, keys });
    },

    async clear(stores: readonly string[]): Promise<boolean> {
      if (closed) return false;
      return bridge.clear({ name, stores });
    },

    async getOutbox(page?: OutboxPage): Promise<OutboxEntry[]> {
      if (closed) return [];
      return bridge.getOutbox({ name, page });
    },

    async getOutboxEntry(seq: number): Promise<OutboxEntry | null> {
      if (closed) return null;
      return bridge.getOutboxEntry({ name, seq });
    },

    async putOutboxEntries(entries: readonly OutboxEntry[]): Promise<boolean> {
      if (closed) return false;
      return bridge.putOutboxEntries({ name, entries });
    },

    async deleteOutboxEntries(seqs: readonly number[]): Promise<boolean> {
      if (closed) return false;
      return bridge.deleteOutboxEntries({ name, seqs });
    },
  };
}
