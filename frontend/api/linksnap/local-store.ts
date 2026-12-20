import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import type { LocalStoreScopeBase } from '@/frontend/shared/local-store/open-product-store';
import type { RecordAccess } from '@/frontend/shared/local-store/records';
import { openProductStoreWithNativeFallback } from '@/frontend/shared/local-store/select-product-store';
import type { OutboxStore } from '@/frontend/shared/local-store/sync-engine';
import { uuidv7 } from '@/frontend/shared/local-store/uuid';
import {
  OUTBOX_STORE,
  type NewOutboxEntry,
  type OutboxEntry,
  type OutboxPage,
} from '@/frontend/shared/local-store/outbox';

const PRODUCT = 'linksnap';
const LINKS_STORE = 'links';
const META_STORE = 'meta';
const SYNC_CURSOR_KEY = 'syncCursor';
const CODE_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const CODE_LENGTH = 6;
const MAX_CODE_ATTEMPTS = 8;

/**
 * The local shape of a LinkSnap short link. Keyed by the client-minted
 * `clientId`, because `code` (the slug) can change on edit while identity must
 * stay stable (ADR-0029). `passwordProtected` is a flag only — the plaintext
 * password never lands in the rendered record, only in the Outbox intent until
 * it is replayed and hashed server-side.
 */
export interface LinkRecord {
  clientId: string;
  code: string;
  originalUrl: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  isBlocked: boolean;
  passwordProtected: boolean;
  deletedAt: string | null;
}

export interface LinkCreateInput {
  originalUrl: string;
  customCode?: string;
  password?: string;
  expiresAt?: string | null;
}

export interface LinkUpdateInput {
  newCode?: string;
  originalUrl?: string;
  expiresAt?: string | null;
  /** String sets a new password, null clears it, undefined leaves it unchanged. */
  password?: string | null;
}

/**
 * Forward-only schema. v1 is the rendered data; v2 adds the Outbox alongside it
 * so a write and its replay-intent commit atomically in one transaction; v3
 * adds the meta store holding the paged sync cursor (#2573).
 */
export const LINKSNAP_STORE_VERSION = 3;

export const linksnapStoreMigrations: readonly LocalStoreMigration[] = [
  {
    version: 1,
    migrate: (db) => {
      const links = db.createObjectStore(LINKS_STORE, { keyPath: 'clientId' });
      links.createIndex('by_created_at', 'createdAt');
    },
  },
  {
    version: 2,
    migrate: (db) => {
      // `seq` is auto-increment so replay order is the exact write order.
      db.createObjectStore(OUTBOX_STORE, { keyPath: 'seq', autoIncrement: true });
    },
  },
  {
    version: 3,
    migrate: (db) => {
      db.createObjectStore(META_STORE, { keyPath: 'key' });
    },
  },
];

function sanitizeCode(code: string): string {
  return code.trim().replace(/[^a-zA-Z0-9_-]/g, '');
}

function randomCode(): string {
  let result = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    result += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length));
  }
  return result;
}

/** The client-side twin of the server's `getLinkStatus` (ADR-0027). */
export function linkStatus(
  isBlocked: boolean,
  expiresAt: string | null,
  now: number = Date.now()
): 'active' | 'expired' | 'blocked' {
  if (isBlocked) return 'blocked';
  if (expiresAt && new Date(expiresAt).getTime() < now) return 'expired';
  return 'active';
}

/**
 * The Local Store for LinkSnap: the source of truth the UI renders from, one
 * IndexedDB database per identity (`linksnap__guest`, `linksnap__user:<id>`).
 * Every mutation lands here and enqueues an Outbox intent in the same
 * transaction; the Sync Engine replays those intents to the server (ADR-0027).
 */
export class LinksnapLocalStore {
  private readonly adapter: LocalStoreAdapter;
  private readonly records: RecordAccess;
  private readonly outbox: OutboxStore;

  private constructor(
    scope: LocalStoreScopeBase,
    readonly identity: LocalIdentity
  ) {
    this.adapter = scope.adapter;
    this.records = scope.records;
    this.outbox = scope.outbox;
  }

  subscribeWrites(listener: () => void): () => void {
    return this.records.subscribeWrites(listener);
  }

  static async open(
    identity: LocalIdentity,
    factory: IDBFactory = globalThis.indexedDB
  ): Promise<LinksnapLocalStore> {
    const scope = await openProductStoreWithNativeFallback({
      product: PRODUCT,
      identity,
      migrations: linksnapStoreMigrations,
      stores: {
        [LINKS_STORE]: 'clientId',
        [META_STORE]: 'key',
      },
      factory,
      nativeVersion: LINKSNAP_STORE_VERSION,
      nativeRecordStores: [LINKS_STORE, META_STORE],
    });
    return new LinksnapLocalStore(scope, identity);
  }

  /**
   * Closes this holder's lease: work already in flight settles first, and every
   * operation after this one resolves without touching the store (#204). The
   * shared connection itself stays open for the document (#494).
   */
  close(): void {
    this.adapter.close();
  }

  // --- Links ----------------------------------------------------------------

  async getLinks(): Promise<LinkRecord[]> {
    const rows = await this.records.readAll<LinkRecord>(LINKS_STORE);
    return rows
      .filter((row) => !row.deletedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getAllLinks(): Promise<LinkRecord[]> {
    return this.records.readAll<LinkRecord>(LINKS_STORE);
  }

  private async ensureUniqueCode(candidate: string | undefined): Promise<string> {
    if (candidate) {
      const exists = (await this.records.readAll<LinkRecord>(LINKS_STORE)).some(
        (row) => row.code === candidate
      );
      if (!exists) return candidate;
    }
    const used = new Set(
      (await this.records.readAll<LinkRecord>(LINKS_STORE)).map((row) => row.code)
    );
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      const code = randomCode();
      if (!used.has(code)) return code;
    }
    // Last resort: a longer, near-certainly-unique code.
    return `${randomCode()}${randomCode()}`.slice(0, 12);
  }

  async createLink(input: LinkCreateInput): Promise<LinkRecord> {
    const now = new Date().toISOString();
    const clientId = uuidv7();
    const custom = input.customCode ? sanitizeCode(input.customCode) : undefined;
    const code = await this.ensureUniqueCode(custom);
    const record: LinkRecord = {
      clientId,
      code,
      originalUrl: input.originalUrl,
      createdAt: now,
      updatedAt: now,
      expiresAt: input.expiresAt ?? null,
      isBlocked: false,
      passwordProtected: Boolean(input.password),
      deletedAt: null,
    };
    await this.records.commit([[LINKS_STORE, record]], {
      entity: 'link',
      type: 'link.create',
      payload: {
        clientId,
        code,
        originalUrl: record.originalUrl,
        expiresAt: record.expiresAt,
        password: input.password ?? null,
        updatedAt: now,
      },
    });
    return record;
  }

  async updateLink(clientId: string, input: LinkUpdateInput): Promise<LinkRecord> {
    const existing = await this.records.getOne<LinkRecord>(LINKS_STORE, clientId);
    if (!existing) throw new Error(`Link with clientId ${clientId} not found`);
    const now = new Date().toISOString();
    const nextCode = input.newCode ? sanitizeCode(input.newCode) : existing.code;
    const passwordProtected =
      input.password === null ? false : input.password ? true : existing.passwordProtected;
    const updated: LinkRecord = {
      ...existing,
      code: nextCode,
      originalUrl: input.originalUrl ?? existing.originalUrl,
      expiresAt: input.expiresAt !== undefined ? input.expiresAt : existing.expiresAt,
      passwordProtected,
      updatedAt: now,
      deletedAt: null,
    };
    await this.records.commit([[LINKS_STORE, updated]], {
      entity: 'link',
      type: 'link.update',
      // `deletedAt: null` makes the replay a resurrect, so an edit of a
      // tombstoned row (an undo) clears the server tombstone too.
      payload: {
        clientId,
        code: existing.code,
        newCode: nextCode !== existing.code ? nextCode : undefined,
        originalUrl: updated.originalUrl,
        expiresAt: updated.expiresAt,
        password: input.password,
        updatedAt: now,
        deletedAt: null,
      },
    });
    return updated;
  }

  async deleteLink(clientId: string): Promise<boolean> {
    const existing = await this.records.getOne<LinkRecord>(LINKS_STORE, clientId);
    if (!existing) return false;
    const now = new Date().toISOString();
    await this.records.commit([[LINKS_STORE, { ...existing, deletedAt: now, updatedAt: now }]], {
      entity: 'link',
      type: 'link.delete',
      payload: { clientId, code: existing.code, updatedAt: now },
    });
    return true;
  }

  /** Undo of a delete: clears the tombstone locally and on the server (resurrect). */
  async restoreLink(clientId: string): Promise<LinkRecord> {
    const existing = await this.records.getOne<LinkRecord>(LINKS_STORE, clientId);
    if (!existing) throw new Error(`Link with clientId ${clientId} not found`);
    const now = new Date().toISOString();
    const restored: LinkRecord = { ...existing, deletedAt: null, updatedAt: now };
    await this.records.commit([[LINKS_STORE, restored]], {
      entity: 'link',
      type: 'link.update',
      // `originalUrl` is always sent so the replay is a genuine change the
      // server accepts; `deletedAt: null` clears the tombstone.
      payload: {
        clientId,
        code: existing.code,
        originalUrl: existing.originalUrl,
        expiresAt: existing.expiresAt,
        updatedAt: now,
        deletedAt: null,
      },
    });
    return restored;
  }

  // --- Bulk / lifecycle -----------------------------------------------------

  /** Seeds the server's data once, then the store is authoritative. */
  async seedIfEmpty(seed: readonly LinkRecord[]): Promise<void> {
    if (!(await this.isEmpty())) return;
    const now = new Date().toISOString();
    const writes: Array<[string, unknown]> = seed.map((row) => [
      LINKS_STORE,
      {
        ...row,
        clientId: row.clientId,
        updatedAt: row.updatedAt ?? now,
        deletedAt: row.deletedAt ?? null,
      },
    ]);
    if (writes.length > 0) await this.records.commit(writes);
  }

  // --- Server merge & guest claim -------------------------------------------

  /**
   * Removes the confirmed local rows while preserving every row that still has
   * a queued Outbox intent. Called when the server answers `resetRequired`
   * (cursor predates tombstone retention, or a pre-paging store had no cursor):
   * rows absent from the authoritative snapshot walk are deletes this device
   * must forget, while unflushed writes stay authoritative (#2573).
   */
  async clearConfirmedLinks(): Promise<void> {
    const [local, outbox] = await Promise.all([this.getAllLinks(), this.getOutbox()]);
    const pending = pendingKeys(outbox);
    const keys = local.filter((row) => !pending.has(row.clientId)).map((row) => row.clientId);
    if (keys.length > 0) await this.records.delete(LINKS_STORE, keys);
  }

  // --- Sync cursor ----------------------------------------------------------

  async getSyncCursor(): Promise<string | null> {
    const row = await this.records.getOne<{ key: string; value: string }>(
      META_STORE,
      SYNC_CURSOR_KEY
    );
    return row?.value ?? null;
  }

  async setSyncCursor(value: string | null): Promise<void> {
    if (value === null) {
      await this.records.delete(META_STORE, [SYNC_CURSOR_KEY]);
      return;
    }
    await this.records.commit([[META_STORE, { key: SYNC_CURSOR_KEY, value }]]);
  }

  /**
   * Merges server rows into the store, last-write-wins on `updatedAt` with the
   * server as the tiebreaker (ADR-0029). Rows with a queued local intent are
   * left alone: the device's unflushed edit must not be clobbered by an older
   * server copy.
   */
  async mergeServerData(server: readonly LinkRecord[]): Promise<void> {
    const [local, outbox] = await Promise.all([this.getAllLinks(), this.getOutbox()]);
    const pending = pendingKeys(outbox);
    const localByKey = new Map(local.map((row) => [row.clientId, row]));

    const writes: Array<[string, unknown]> = [];
    for (const incoming of server) {
      const key = incoming.clientId;
      if (pending.has(key)) continue;
      const existing = localByKey.get(key);
      if (!existing || isServerNewer(incoming.updatedAt, existing.updatedAt)) {
        writes.push([
          LINKS_STORE,
          { ...existing, ...incoming, clientId: key, deletedAt: incoming.deletedAt ?? null },
        ]);
      }
    }
    if (writes.length > 0) await this.records.commit(writes);
  }

  /**
   * Claims a guest store's links into this (signed-in) store: dedupe by
   * `clientId`, LWW on `updatedAt`, and re-enqueue the guest intents so offline
   * work is pushed under the account (ADR-0027).
   */
  async claimFrom(guest: LinksnapLocalStore): Promise<void> {
    const [guestData, guestOutbox, local] = await Promise.all([
      guest.getAllLinks(),
      guest.getOutbox(),
      this.getAllLinks(),
    ]);

    const localByKey = new Map(local.map((row) => [row.clientId, row]));
    const writes: Array<[string, unknown]> = [];
    for (const incoming of guestData) {
      const existing = localByKey.get(incoming.clientId);
      if (!existing || isServerNewer(incoming.updatedAt, existing.updatedAt)) {
        writes.push([LINKS_STORE, { ...existing, ...incoming, clientId: incoming.clientId }]);
      }
    }
    // Re-home the guest's pending intents onto the account outbox. Drop `seq`
    // so the account store assigns fresh, monotonic keys in iteration order.
    for (const entry of guestOutbox) {
      const intent: NewOutboxEntry = { ...entry };
      delete (intent as Partial<OutboxEntry>).seq;
      writes.push([OUTBOX_STORE, intent]);
    }

    if (writes.length > 0) {
      const claimed = await this.records.commit(writes);
      // Absorb the guest only once its rows are actually here: a commit that
      // no-ops because this store is closing (#204) must not wipe data it never
      // copied.
      if (!claimed) return;
    }
    await guest.clear();
  }

  // --- Outbox ---------------------------------------------------------------
  // Data access is shared with the worker realm (`outbox-access.ts`); this store
  // contributes only its write notification.

  async getOutbox(page?: OutboxPage): Promise<OutboxEntry[]> {
    return this.outbox.getOutbox(page);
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

  /** Empties every owned store. */
  async clear(): Promise<void> {
    await this.records.clear([LINKS_STORE, OUTBOX_STORE, META_STORE]);
  }

  /** True when the store has received no writes yet (safe to seed). */
  async isEmpty(): Promise<boolean> {
    const links = await this.records.readAll<LinkRecord>(LINKS_STORE);
    return links.length === 0;
  }
}

function isServerNewer(serverUpdatedAt?: string, localUpdatedAt?: string): boolean {
  if (!localUpdatedAt) return true;
  if (!serverUpdatedAt) return false;
  return serverUpdatedAt > localUpdatedAt;
}

/** The local keys that currently have a queued intent. */
function pendingKeys(outbox: OutboxEntry[]): Set<string> {
  const pending = new Set<string>();
  for (const entry of outbox) {
    const payload = (entry.payload ?? {}) as Record<string, unknown>;
    const id = (payload.clientId as string | undefined) ?? (payload.id as string | undefined);
    if (id) pending.add(id);
  }
  return pending;
}
