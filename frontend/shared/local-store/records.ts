import type {
  CommitChangesOptions,
  LocalStoreAdapter,
  LocalStoreKey,
  RecordChange,
  RecordIntent,
} from '@/frontend/shared/local-store/adapter';
import type { LocalStoreMirror } from '@/frontend/shared/local-store/mirror';
import type { NewOutboxEntry } from '@/frontend/shared/local-store/outbox';
import { uuidv7 } from '@/frontend/shared/local-store/uuid';

export type { RecordChange, RecordIntent } from '@/frontend/shared/local-store/adapter';

/**
 * The record half of a Local Store, on its own for the same reason the Outbox
 * half is (`outbox-access.ts`): every product store had grown its own copy of
 * these methods, and the copies had already drifted into three contracts.
 *
 * A product store now owns only what is genuinely its own — the store names and
 * key paths, the migration chain, its typed reads and writes, and its `PRODUCT`
 * constant. The transaction, the mirror update in the same tick and the write
 * notification live here once (#494, ADR-0058); the storage backend is behind
 * the adapter seam (#2620).
 */

/** The pair form every product but Quran commits: `[store, value]` means a `put`. */
export type RecordWrites = ReadonlyArray<readonly [store: string, value: unknown]>;

/**
 * The record methods every product store shares, plus the escapers a product
 * still needs for its own choreography: a bulk clear, a hand-rolled coalescing
 * transaction, and the mirror's notification for both halves.
 */
export interface RecordAccess {
  /** A store's rows, through the mirror when it is hydrated (#494). */
  readAll<T>(store: string): Promise<T[]>;
  /** One row by its primary key; never served from the mirror. */
  getOne<T>(store: string, key: LocalStoreKey): Promise<T | null>;
  /**
   * Commits `put` pairs and, when present, the Outbox intent atomically.
   *
   * Resolves false when nothing was written: the store is closing (#204), or the
   * queue is at `MAX_PENDING` and refused the new write before its row (#2446).
   * Either way the caller's row is not on disk.
   */
  commit(
    writes: RecordWrites,
    intent?: RecordIntent,
    options?: CommitChangesOptions
  ): Promise<boolean>;
  /** Like {@link commit}, for writes that mix `put` and `delete` (Quran's merge). */
  commitChanges(
    changes: readonly RecordChange[],
    intent?: RecordIntent,
    options?: CommitChangesOptions
  ): Promise<boolean>;
  /** Deletes rows by key; the store's mirror is dropped, not patched row by row. */
  delete(store: string, keys: readonly LocalStoreKey[]): Promise<void>;
  /** Empties every named store and forgets their mirrors. */
  clear(stores: readonly string[]): Promise<boolean>;
  /** The queued intent for a write, with the store's own stamping rule applied. */
  entry(intent: RecordIntent): NewOutboxEntry;
  /** Wakes the owning store's subscribers after a committed write. */
  subscribeWrites(listener: () => void): () => void;
  /** The same notification, for the Outbox half's mutations. */
  notifyWrites(): void;
}

export interface RecordAccessOptions {
  /** The mirror the store feeds and reads through (#494). */
  mirror: LocalStoreMirror;
  /** Object store name -> the key path the mirror indexes it by. */
  stores?: Readonly<Record<string, string>>;
  /**
   * True when a queued intent's payload should carry the entry's own id as
   * `clientId`. Quran's rows have natural keys — there is no row id to carry —
   * so what the server's `client_id` records is *which write* landed last.
   */
  stampClientId?: boolean;
}

export function createRecordAccess(
  adapter: LocalStoreAdapter,
  options: RecordAccessOptions
): RecordAccess {
  const { mirror } = options;
  if (options.stores) mirror.declare(options.stores);

  const listeners = new Set<() => void>();

  const notifyWrites = (): void => {
    for (const listener of listeners) listener();
  };

  const entry = (intent: RecordIntent): NewOutboxEntry => {
    const id = uuidv7();
    return {
      id,
      entity: intent.entity,
      type: intent.type,
      payload: options.stampClientId
        ? { ...(intent.payload as Record<string, unknown>), clientId: id }
        : intent.payload,
      createdAt: Date.now(),
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    };
  };

  /**
   * One atomic backend commit for the records and, when present, their intent.
   * Returns false when the store is closing and nothing was written (#204), so a
   * caller that must not run a follow-up it cannot undo can check first.
   */
  const apply = async (
    changes: readonly RecordChange[],
    intent?: RecordIntent,
    options?: CommitChangesOptions
  ): Promise<boolean> => {
    if (changes.length === 0 && !intent && (options?.replaceOutboxTypes?.length ?? 0) === 0) {
      return true;
    }

    const committed = await adapter.commitChanges(
      changes,
      intent ? entry(intent) : undefined,
      options
    );
    if (!committed) return false;

    // The mirror is updated in the same tick the write commits, so a subscriber
    // that reads on `notifyWrites` sees the new rows (#494). A store that lost
    // rows is dropped rather than patched: the mirror caches whole stores, and a
    // half-updated list is a lie the next read has to fix.
    const deleted = new Set(
      changes.flatMap((change) => ('delete' in change ? [change.store] : []))
    );
    for (const change of changes) {
      if (!('put' in change) || deleted.has(change.store)) continue;
      mirror.put(change.store, change.put);
    }
    for (const store of deleted) mirror.drop(store);
    notifyWrites();
    return true;
  };

  return {
    async readAll<T>(store: string): Promise<T[]> {
      if (adapter.isClosed) return [];

      // A copy: the mirror's array belongs to every holder, and a caller that
      // sorts its list in place must not reorder the next one.
      const mirrored = mirror.read<T>(store);
      if (mirrored) return [...mirrored];

      const rows = await adapter.readAll<T>(store);
      if (!adapter.isClosed) mirror.fill(store, rows);
      return rows;
    },

    getOne<T>(store: string, key: LocalStoreKey): Promise<T | null> {
      return adapter.getOne<T>(store, key);
    },

    commit(writes, intent, options) {
      return apply(
        writes.map(([store, value]): RecordChange => ({ store, put: value })),
        intent,
        options
      );
    },

    commitChanges(changes, intent, options) {
      return apply(changes, intent, options);
    },

    async delete(store, keys) {
      if (keys.length === 0) return;

      if (!(await adapter.delete(store, keys))) return;

      // The mirror caches whole stores and has no per-row delete: dropping it
      // costs the next read a re-hydration, which is cheaper than serving a list
      // the sweep already removed a row from.
      mirror.drop(store);
      notifyWrites();
    },

    async clear(stores) {
      if (stores.length === 0) return true;

      if (!(await adapter.clear(stores))) return false;

      for (const store of stores) mirror.drop(store);
      notifyWrites();
      return true;
    },

    entry,

    subscribeWrites(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    notifyWrites,
  };
}
