import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import { COMPOSER_DRAFT_RETENTION_MS } from '@/shared/text/draft-retention';
import type { LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import type { LocalStoreScopeBase } from '@/frontend/shared/local-store/open-product-store';
import type { RecordAccess } from '@/frontend/shared/local-store/records';
import { openProductStoreWithNativeFallback } from '@/frontend/shared/local-store/select-product-store';

const PRODUCT = 'drafts';
const DRAFTS_STORE = 'drafts';

/**
 * How long an unsent composer draft stays on the device.
 *
 * It follows the chats' own thirty-day cache window (#1033): a draft is a
 * sentence the member abandoned, not a document the product promises to keep
 * forever. Opening a composer refreshes the row, so a draft in use never
 * expires; only one left untouched for a month goes.
 */
export { COMPOSER_DRAFT_RETENTION_MS };

/** The first schema: one row per composer scope, keyed by its full key. */
export const DRAFTS_STORE_VERSION = 1;

export const draftsStoreMigrations: readonly LocalStoreMigration[] = [
  {
    version: 1,
    migrate: (db) => {
      const drafts = db.createObjectStore(DRAFTS_STORE, { keyPath: 'key' });
      // The retention sweep walks this one.
      drafts.createIndex('by_updated', 'updatedAt');
    },
  },
];

/** What kind of composer wrote a draft; the key's prefix carries the same answer. */
export type ComposerDraftScope =
  'chat' | 'comment' | 'assistant' | 'post' | 'note' | 'deck' | 'card';

/** One unsent composer draft as the device holds it. */
export interface ComposerDraft {
  /** `chat:<conversationId>`, `comment:<postId>` or `assistant:<key>`. */
  key: string;
  scope: ComposerDraftScope;
  /** Exactly what the member typed, spaces and newlines included. */
  body: string;
  /** Epoch milliseconds of the last keystroke that reached the device. */
  updatedAt: number;
}

/** The key of one conversation's chat draft. */
export function chatDraftKey(conversationId: string): string {
  return `chat:${conversationId}`;
}

/** The key of one post's comment draft. */
export function commentDraftKey(postId: string): string {
  return `comment:${postId}`;
}

/**
 * The key of a first message to the assistant: one per specialist, and one for
 * the general assistant that both «محادثة جديدة» and the floating panel open.
 */
export function assistantDraftKey(specialistKey: string | null): string {
  return specialistKey ? `assistant:${specialistKey}` : 'assistant:new';
}

/** The key of the note composer: a note has no id until it is created. */
export function noteDraftKey(): string {
  return 'note:new';
}

/** The key of a brand-new community post; an edit is the post's own record. */
export function postDraftKey(): string {
  return 'post:new';
}

/** The key of a deck composer; a new deck is one scope per tab. */
export function deckDraftKey(deckId: string | null): string {
  return deckId ? `deck:${deckId}` : 'deck:new';
}

/**
 * The key of a card composer. A new card belongs to the deck it will join, so
 * two decks' half-written cards never trade places.
 */
export function cardDraftKey(cardId: string | null, deckId: string): string {
  return cardId ? `card:${cardId}` : `card:new:${deckId}`;
}

const SCOPES: readonly ComposerDraftScope[] = [
  'chat',
  'comment',
  'assistant',
  'post',
  'note',
  'deck',
  'card',
];

function scopeOf(key: string): ComposerDraftScope {
  const scope = key.slice(0, key.indexOf(':')) as ComposerDraftScope;
  if (SCOPES.includes(scope)) return scope;
  throw new Error(`unknown composer draft key: ${key}`);
}

/**
 * The Composer Drafts Store: the unsent words of the chat, comment, and
 * assistant composers, partitioned by identity like every other Local Store
 * (`drafts__user:<id>`).
 *
 * It is deliberately not a sync store: a draft has no server row, no Outbox
 * intent, and no plan slot. It exists so a refresh, a closed tab, or a phone
 * that killed the app leaves the member where they were — WhatsApp's promise,
 * not Telegram's cross-device one (that would be a separate decision about
 * storing unsent text on the server).
 */
export class DraftsLocalStore {
  private readonly adapter: LocalStoreAdapter;
  private readonly records: RecordAccess;

  private constructor(scope: LocalStoreScopeBase) {
    this.adapter = scope.adapter;
    this.records = scope.records;
  }

  static async open(
    identity: LocalIdentity,
    factory: IDBFactory = globalThis.indexedDB
  ): Promise<DraftsLocalStore> {
    const scope = await openProductStoreWithNativeFallback({
      product: PRODUCT,
      identity,
      migrations: draftsStoreMigrations,
      stores: { [DRAFTS_STORE]: 'key' },
      factory,
      nativeVersion: DRAFTS_STORE_VERSION,
      nativeRecordStores: [DRAFTS_STORE],
      nativeHasOutbox: false,
    });
    return new DraftsLocalStore(scope);
  }

  /** Closes this holder's lease; the shared connection stays open (#494). */
  close(): void {
    this.adapter.close();
  }

  /** One scope's draft, or null when nothing is waiting there. */
  async getDraft(key: string): Promise<ComposerDraft | null> {
    return this.records.getOne<ComposerDraft>(DRAFTS_STORE, key);
  }

  /**
   * Records what the member has typed. An empty body deletes the row: an empty
   * draft is not a draft, and keeping one would make every composer look busy.
   */
  async saveDraft(key: string, body: string, now: number = Date.now()): Promise<void> {
    if (body.trim().length === 0) {
      await this.deleteDraft(key);
      return;
    }
    await this.records.commit([
      [DRAFTS_STORE, { key, scope: scopeOf(key), body, updatedAt: now } as ComposerDraft],
    ]);
  }

  /** The words were sent (or the member wiped them): the row goes with them. */
  deleteDraft(key: string): Promise<void> {
    return this.records.delete(DRAFTS_STORE, [key]);
  }

  /** Drops drafts untouched for the retention window. Run when a store opens. */
  async prune(now: number = Date.now()): Promise<number> {
    const cutoff = now - COMPOSER_DRAFT_RETENTION_MS;
    const rows = await this.records.readAll<ComposerDraft>(DRAFTS_STORE);
    const keys = rows.filter((row) => row.updatedAt <= cutoff).map((row) => row.key);
    if (keys.length > 0) await this.records.delete(DRAFTS_STORE, keys);
    return keys.length;
  }

  /** Empties the store — a hard reset, not a sign-out (the namespace stays). */
  clear(): Promise<void> {
    return this.records.clear([DRAFTS_STORE]).then(() => undefined);
  }
}
