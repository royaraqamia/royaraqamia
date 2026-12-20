import {
  GUEST_IDENTITY,
  localStoreName,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import { openLocalStore, type LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { LocalStoreConnection } from '@/frontend/shared/local-store/connection';
import { createIndexedDbAdapter } from '@/frontend/shared/local-store/indexeddb-adapter';
import {
  OUTBOX_STORE,
  type NewOutboxEntry,
  type OutboxEntry,
  type OutboxPage,
} from '@/frontend/shared/local-store/outbox';
import { uuidv7 } from '@/frontend/shared/local-store/uuid';
import { createOutboxAccess } from '@/frontend/shared/local-store/outbox-access';
import type { OutboxStore } from '@/frontend/shared/local-store/sync-engine';

const PRODUCT = 'leads';

/** A durable write-intent for one lead-form submission. */
export interface LeadIntent {
  entity: string;
  type: string;
  payload: unknown;
}

/**
 * Training, project-request and retainer submissions are anonymous, so their
 * Outbox is the guest namespace: one durable queue holds their pending submits
 * on the device until the server has acknowledged each one (ticket #169).
 *
 * «اشترك الآن» is the exception: its server row is bound to the session's
 * account, so a queued subscription belongs to the account that wrote it and
 * lives in that account's namespace (#1084). Sharing the guest queue would let
 * one account's pending request replay under the next account's session.
 */
export const LEADS_STORE_VERSION = 1;

export const leadsStoreMigrations: readonly LocalStoreMigration[] = [
  {
    version: 1,
    migrate: (db) => {
      // `seq` is auto-increment so replay order is the exact write order.
      db.createObjectStore(OUTBOX_STORE, { keyPath: 'seq', autoIncrement: true });
    },
  },
];

/**
 * The Local Store behind the non-inventory lead forms. It holds only the Outbox:
 * a lead is delivered, not owned, so there is no local copy to render and no
 * server merge — the entry is removed once the server accepts the replay.
 *
 * Every operation goes through the connection (#204), so a Sync Engine flush
 * that outlives its owning hook resolves as a no-op instead of throwing on a
 * closed connection.
 */
export class LeadsLocalStore {
  private readonly adapter: LocalStoreAdapter;
  private readonly outbox: OutboxStore;
  private readonly writeListeners = new Set<() => void>();

  private constructor(
    db: IDBDatabase,
    name: string,
    readonly identity: LocalIdentity
  ) {
    this.adapter = createIndexedDbAdapter(new LocalStoreConnection(db), name);
    this.outbox = createOutboxAccess(this.adapter, () => this.notifyWrites());
  }

  subscribeWrites(listener: () => void): () => void {
    this.writeListeners.add(listener);
    return () => {
      this.writeListeners.delete(listener);
    };
  }

  private notifyWrites(): void {
    for (const listener of this.writeListeners) listener();
  }

  /**
   * Opens the Outbox for one identity: the guest namespace by default, or an
   * account's when the caller is a form whose request belongs to that account.
   */
  static async open(
    identity: LocalIdentity = GUEST_IDENTITY,
    factory: IDBFactory = globalThis.indexedDB
  ): Promise<LeadsLocalStore> {
    const name = localStoreName(PRODUCT, identity);
    const db = await openLocalStore(name, leadsStoreMigrations, factory);
    return new LeadsLocalStore(db, name, identity);
  }

  /**
   * Closes the connection: work already in flight settles first, and every
   * operation after this one resolves without touching IndexedDB (#204).
   */
  close(): void {
    this.adapter.close();
  }

  // --- Outbox ---------------------------------------------------------------
  // Data access is shared with the worker realm (`outbox-access.ts`); this store
  // contributes only its write notification.

  getOutbox(page?: OutboxPage): Promise<OutboxEntry[]> {
    return this.outbox.getOutbox(page);
  }

  /** Durably queues one submission for replay. */
  async enqueue(intent: LeadIntent): Promise<void> {
    const entry: NewOutboxEntry = {
      id: uuidv7(),
      entity: intent.entity,
      type: intent.type,
      payload: intent.payload,
      createdAt: Date.now(),
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    };

    const queued = await this.adapter.commitChanges([{ store: OUTBOX_STORE, put: entry }]);
    if (queued) this.notifyWrites();
  }

  async removeOutbox(seq: number): Promise<void> {
    await this.outbox.removeOutbox(seq);
  }

  async patchOutbox(seq: number, patch: Partial<OutboxEntry>): Promise<void> {
    await this.outbox.patchOutbox(seq, patch);
  }

  async retryFailedOutbox(): Promise<void> {
    await this.outbox.retryFailedOutbox();
  }

  /** Retention (#1653, ADR-0273): the dead intents past their window. */
  discardDead(now: number): Promise<number> {
    return this.outbox.discardDead(now);
  }
}
