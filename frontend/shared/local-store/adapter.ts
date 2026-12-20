import type { NewOutboxEntry, OutboxEntry, OutboxPage } from '@/frontend/shared/local-store/outbox';

/**
 * The storage adapter seam behind the Local Store (#2620).
 *
 * Product stores and the Sync Engine speak the typed Local Store operations
 * (`readAll`, `getOne`, `commit`, `commitChanges`, `delete`, `clear`, the
 * Outbox and the mirror), not IndexedDB. The web origin backs those operations
 * with IndexedDB (`indexeddb-adapter.ts`); the bundled shell will select the
 * native encrypted adapter (`native-adapter.ts`) behind the same contract.
 *
 * This file deliberately names no IndexedDB type. An adapter is one identity's
 * database: it holds records in named stores, an ordered Outbox, and the
 * transactional invariant that a record write and its Outbox intent land
 * together or not at all.
 */
export type LocalStoreKey =
  string | number | Date | ArrayBuffer | ArrayBufferView | LocalStoreKey[];

/** A durable write-intent paired with the mutation that produced it. */
export interface RecordIntent {
  entity: string;
  type: string;
  payload: unknown;
}

/** One record write: a `put`, or a `delete` by primary key. */
export type RecordChange =
  { store: string; put: unknown } | { store: string; delete: LocalStoreKey };

/** Options for an atomic record + intent commit. */
export interface CommitChangesOptions {
  /**
   * Outbox intent types this commit replaces: queued entries of these types
   * are removed in the same transaction before the new intent is written
   * (singleton intents such as the Quran reading position).
   */
  replaceOutboxTypes?: readonly string[];
}

/**
 * The operations every Local Store backend answers.
 *
 * The adapter owns durability and atomicity only. The mirror, subscribers and
 * Outbox entry construction stay in the shared layers above it, so a new
 * backend cannot drift from the Local Store's contract.
 */
export interface LocalStoreAdapter {
  readonly name: string;
  /** True once `close()` has run; every later operation no-ops. */
  readonly isClosed: boolean;
  close(): void;
  readAll<T>(store: string): Promise<T[]>;
  getOne<T>(store: string, key: LocalStoreKey): Promise<T | null>;
  /**
   * Applies `changes`, any replaced singleton intents and, when present,
   * `intent` atomically.
   *
   * Resolves false when the adapter is closed or the Outbox is at
   * {@link MAX_PENDING} and refused the new intent before its row.
   */
  commitChanges(
    changes: readonly RecordChange[],
    intent?: NewOutboxEntry,
    options?: CommitChangesOptions
  ): Promise<boolean>;
  delete(store: string, keys: readonly LocalStoreKey[]): Promise<boolean>;
  clear(stores: readonly string[]): Promise<boolean>;
  getOutbox(page?: OutboxPage): Promise<OutboxEntry[]>;
  getOutboxEntry(seq: number): Promise<OutboxEntry | null>;
  /** Updates existing Outbox rows (patch, retry) in one transaction. */
  putOutboxEntries(entries: readonly OutboxEntry[]): Promise<boolean>;
  /** Removes Outbox rows by `seq` in one transaction. */
  deleteOutboxEntries(seqs: readonly number[]): Promise<boolean>;
}
