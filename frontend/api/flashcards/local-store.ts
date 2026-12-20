import { newFlashcardSchedule, scheduleReview } from '@/shared/flashcards/fsrs';
import {
  hasClozeMarker,
  normalizeCardText,
  normalizeDeckDescription,
  normalizeDeckTitle,
} from '@/shared/contracts/flashcards-constants';
import type {
  DeckSharePreview,
  Flashcard,
  FlashcardDeck,
  FlashcardGrade,
  FlashcardKind,
  FlashcardReview,
  FlashcardsSyncSnapshot,
} from '@/shared/contracts/flashcards';
import { isBundledOrigin } from '@/shared/contracts/app-native';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { LocalStoreMigration } from '@/frontend/shared/local-store/idb';
import {
  openProductStore,
  type LocalStoreScopeBase,
  type ProductStoreScope,
} from '@/frontend/shared/local-store/open-product-store';
import type { RecordAccess } from '@/frontend/shared/local-store/records';
import type { OutboxStore } from '@/frontend/shared/local-store/sync-engine';
import { uuidv7 } from '@/frontend/shared/local-store/uuid';
import { assertOwnedItemSlot } from '@/frontend/shared/plans/plan-limits';
import {
  OUTBOX_STORE,
  type NewOutboxEntry,
  type OutboxEntry,
  type OutboxPage,
} from '@/frontend/shared/local-store/outbox';

const PRODUCT = 'flashcards';
const DECKS_STORE = 'decks';
const CARDS_STORE = 'cards';
const REVIEWS_STORE = 'reviews';
const META_STORE = 'meta';

const SYNC_CURSOR_KEY = 'syncCursor';

export interface DeckWriteInputLocal {
  title?: string;
  description?: string;
}

export interface CardWriteInputLocal {
  kind?: FlashcardKind;
  front?: string;
  back?: string;
}

/** The one rejection a store write can raise; the UI owns the wording. */
export class FlashcardStoreRejected extends Error {
  constructor(readonly reason: 'deck-missing' | 'cloze-marker' | 'card-missing') {
    super(reason);
    this.name = 'FlashcardStoreRejected';
  }
}

/**
 * Forward-only schema. Version 1 is the whole store: two owned rows, the
 * append-only review log the scheduler writes, the cursor and the Outbox.
 */
export const FLASHCARDS_STORE_VERSION = 1;

export const flashcardsStoreMigrations: readonly LocalStoreMigration[] = [
  {
    version: 1,
    migrate: (db) => {
      const decks = db.createObjectStore(DECKS_STORE, { keyPath: 'clientId' });
      decks.createIndex('by_updated_at', 'updatedAt');
      const cards = db.createObjectStore(CARDS_STORE, { keyPath: 'clientId' });
      cards.createIndex('by_deck', 'deckId');
      cards.createIndex('by_due', 'dueAt');
      db.createObjectStore(REVIEWS_STORE, { keyPath: 'clientId' });
      db.createObjectStore(META_STORE, { keyPath: 'key' });
      // `seq` is auto-increment so replay order is the exact write order.
      db.createObjectStore(OUTBOX_STORE, { keyPath: 'seq', autoIncrement: true });
    },
  },
];

/**
 * The Local Store for Flashcards: the source of truth the UI renders from, one
 * IndexedDB database per identity (`flashcards__guest`, `flashcards__user:<id>`).
 *
 * Every mutation lands here and enqueues an Outbox intent in the same
 * transaction; the Sync Engine replays those intents to the server. A review is
 * scheduled on the device with the same FSRS module the server re-runs, so the
 * queue keeps working offline and the card moves exactly once.
 */
export class FlashcardsLocalStore {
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
  ): Promise<FlashcardsLocalStore> {
    const stores = {
      [DECKS_STORE]: 'clientId',
      [CARDS_STORE]: 'clientId',
      [REVIEWS_STORE]: 'clientId',
      [META_STORE]: 'key',
    };
    if (typeof location !== 'undefined' && isBundledOrigin(location.origin)) {
      try {
        const { openProductStoreWithNativeFallback } =
          await import('@/frontend/shared/local-store/select-product-store');
        const scope = await openProductStoreWithNativeFallback({
          product: PRODUCT,
          identity,
          migrations: flashcardsStoreMigrations,
          stores,
          factory,
          nativeVersion: FLASHCARDS_STORE_VERSION,
          nativeRecordStores: [DECKS_STORE, CARDS_STORE, REVIEWS_STORE, META_STORE],
        });
        return new FlashcardsLocalStore(scope, identity);
      } catch {
        // Fall through to the web IndexedDB path below.
      }
    }
    const scope: ProductStoreScope = await openProductStore({
      product: PRODUCT,
      identity,
      migrations: flashcardsStoreMigrations,
      stores,
      factory,
    });
    return new FlashcardsLocalStore(scope, identity);
  }

  close(): void {
    this.adapter.close();
  }

  // --- Reads ----------------------------------------------------------------

  /** The live decks, by title — the product's own order, not the clock's. */
  async getDecks(): Promise<FlashcardDeck[]> {
    const rows = await this.records.readAll<FlashcardDeck>(DECKS_STORE);
    return rows
      .filter((deck) => !deck.deletedAt)
      .sort((a, b) => a.title.localeCompare(b.title, 'ar'));
  }

  async getDeck(id: string): Promise<FlashcardDeck | null> {
    return this.records.getOne<FlashcardDeck>(DECKS_STORE, id);
  }

  /** A deck's live cards, in the order they were written. */
  async getCards(deckId: string): Promise<Flashcard[]> {
    const rows = await this.records.readAll<Flashcard>(CARDS_STORE);
    return rows
      .filter((card) => card.deckId === deckId && !card.deletedAt)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getCard(id: string): Promise<Flashcard | null> {
    return this.records.getOne<Flashcard>(CARDS_STORE, id);
  }

  /** The live cards whose next review is due, soonest first. */
  async getDueCards(deckId?: string, now: Date = new Date()): Promise<Flashcard[]> {
    const rows = await this.records.readAll<Flashcard>(CARDS_STORE);
    return rows
      .filter(
        (card) =>
          !card.deletedAt &&
          (deckId === undefined || card.deckId === deckId) &&
          card.dueAt !== null &&
          new Date(card.dueAt).getTime() <= now.getTime()
      )
      .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));
  }

  /** The live cards that have never been graded, in authoring order. */
  async getNewCards(deckId?: string): Promise<Flashcard[]> {
    const rows = await this.records.readAll<Flashcard>(CARDS_STORE);
    return rows
      .filter(
        (card) =>
          !card.deletedAt &&
          (deckId === undefined || card.deckId === deckId) &&
          card.state === 'new'
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  // --- Deck writes ----------------------------------------------------------

  async createDeck(input: DeckWriteInputLocal = {}): Promise<FlashcardDeck> {
    const live = await this.getDecks();
    assertOwnedItemSlot(this.identity, 'flashcard_decks', live.length);

    const now = new Date().toISOString();
    const id = uuidv7();
    const deck: FlashcardDeck = {
      id,
      clientId: id,
      title: normalizeDeckTitle(input.title ?? ''),
      description: normalizeDeckDescription(input.description ?? ''),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await this.records.commit([[DECKS_STORE, deck]], {
      entity: 'deck',
      type: 'deck.create',
      payload: {
        clientId: deck.clientId,
        title: deck.title,
        description: deck.description,
        createdAt: deck.createdAt,
        updatedAt: deck.updatedAt,
      },
    });
    return deck;
  }

  async updateDeck(id: string, input: DeckWriteInputLocal): Promise<FlashcardDeck | null> {
    const existing = await this.getDeck(id);
    if (!existing || existing.deletedAt) return null;

    const updated: FlashcardDeck = {
      ...existing,
      title: input.title === undefined ? existing.title : normalizeDeckTitle(input.title),
      description:
        input.description === undefined
          ? existing.description
          : normalizeDeckDescription(input.description),
      updatedAt: new Date().toISOString(),
    };

    await this.records.commit([[DECKS_STORE, updated]], {
      entity: 'deck',
      type: 'deck.update',
      payload: {
        clientId: updated.clientId,
        title: updated.title,
        description: updated.description,
        updatedAt: updated.updatedAt,
      },
    });
    return updated;
  }

  /** Tombstones the deck and its live cards; the server cascades them too. */
  async deleteDeck(id: string): Promise<boolean> {
    const existing = await this.getDeck(id);
    if (!existing || existing.deletedAt) return false;

    const now = new Date().toISOString();
    const cards = await this.getCards(id);
    const writes: Array<[string, unknown]> = [
      [DECKS_STORE, { ...existing, deletedAt: now, updatedAt: now }],
      ...cards.map((card): [string, unknown] => [
        CARDS_STORE,
        { ...card, deletedAt: now, updatedAt: now },
      ]),
    ];

    await this.records.commit(writes, {
      entity: 'deck',
      type: 'deck.delete',
      payload: { clientId: existing.clientId, updatedAt: now },
    });
    return true;
  }

  // --- Card writes ----------------------------------------------------------

  async createCard(deckId: string, input: CardWriteInputLocal = {}): Promise<Flashcard> {
    const deck = await this.getDeck(deckId);
    if (!deck || deck.deletedAt) throw new FlashcardStoreRejected('deck-missing');

    const live = await this.records.readAll<Flashcard>(CARDS_STORE);
    assertOwnedItemSlot(this.identity, 'flashcards', live.filter((card) => !card.deletedAt).length);

    const now = new Date().toISOString();
    const kind = input.kind ?? 'basic';
    const front = normalizeCardText(input.front ?? '');
    if (kind === 'cloze' && !hasClozeMarker(front)) {
      throw new FlashcardStoreRejected('cloze-marker');
    }

    const id = uuidv7();
    const card: Flashcard = {
      id,
      clientId: id,
      deckId,
      kind,
      front,
      back: normalizeCardText(input.back ?? ''),
      ...newFlashcardSchedule(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await this.records.commit([[CARDS_STORE, card]], {
      entity: 'card',
      type: 'card.create',
      payload: {
        clientId: card.clientId,
        deckId: card.deckId,
        kind: card.kind,
        front: card.front,
        back: card.back,
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
      },
    });
    return card;
  }

  async updateCard(id: string, input: CardWriteInputLocal): Promise<Flashcard | null> {
    const existing = await this.getCard(id);
    if (!existing || existing.deletedAt) return null;

    const kind = input.kind ?? existing.kind;
    const front = input.front === undefined ? existing.front : normalizeCardText(input.front);
    if (kind === 'cloze' && !hasClozeMarker(front)) {
      throw new FlashcardStoreRejected('cloze-marker');
    }

    const updated: Flashcard = {
      ...existing,
      kind,
      front,
      back: input.back === undefined ? existing.back : normalizeCardText(input.back),
      updatedAt: new Date().toISOString(),
    };

    await this.records.commit([[CARDS_STORE, updated]], {
      entity: 'card',
      type: 'card.update',
      payload: {
        clientId: updated.clientId,
        kind: updated.kind,
        front: updated.front,
        back: updated.back,
        updatedAt: updated.updatedAt,
      },
    });
    return updated;
  }

  async deleteCard(id: string): Promise<boolean> {
    const existing = await this.getCard(id);
    if (!existing || existing.deletedAt) return false;

    const now = new Date().toISOString();
    await this.records.commit([[CARDS_STORE, { ...existing, deletedAt: now, updatedAt: now }]], {
      entity: 'card',
      type: 'card.delete',
      payload: { clientId: existing.clientId, updatedAt: now },
    });
    return true;
  }

  // --- Shared deck ----------------------------------------------------------

  /**
   * Adds a share link's snapshot to this store as a new deck (ADR-0259).
   *
   * This is the visitor's path: a member's copy happens in one server
   * transaction, because a ten-thousand-card deck replayed from the Outbox
   * would be ten thousand requests. So the whole batch is checked against the
   * identity's ceilings before anything is written — a visitor who is one deck
   * in, or whose deck does not fit the five-card ceiling, gets the refusal and
   * no half deck. Each card is a `card.create` intent, which a later sign-in
   * claims along with the rest of the guest store.
   */
  async importSharedDeck(
    snapshot: Pick<DeckSharePreview, 'title' | 'description' | 'cards'>
  ): Promise<FlashcardDeck> {
    const [allDecks, allCards] = await Promise.all([
      this.records.readAll<FlashcardDeck>(DECKS_STORE),
      this.records.readAll<Flashcard>(CARDS_STORE),
    ]);
    const liveDecks = allDecks.filter((deck) => !deck.deletedAt).length;
    const liveCards = allCards.filter((card) => !card.deletedAt).length;
    const incoming = snapshot.cards.length;

    assertOwnedItemSlot(this.identity, 'flashcard_decks', liveDecks);
    // The slot check is "count before the write", so a batch that lands exactly
    // on the ceiling passes: the last card is the one that takes the final slot.
    if (incoming > 0) {
      assertOwnedItemSlot(this.identity, 'flashcards', liveCards + incoming - 1);
    }

    const now = new Date().toISOString();
    const stamp = Date.parse(now);
    const deckId = uuidv7();

    // Validate every card before the first write, so a refusal cannot leave a
    // deck with a prefix of its cards.
    const cards = snapshot.cards.map((input, index): Flashcard => {
      const front = normalizeCardText(input.front);
      if (input.kind === 'cloze' && !hasClozeMarker(front)) {
        throw new FlashcardStoreRejected('cloze-marker');
      }
      const id = uuidv7();
      return {
        id,
        clientId: id,
        deckId,
        kind: input.kind,
        front,
        back: normalizeCardText(input.back),
        ...newFlashcardSchedule(),
        // The millisecond offset keeps the authoring order the snapshot had.
        createdAt: new Date(stamp + index).toISOString(),
        updatedAt: now,
        deletedAt: null,
      };
    });

    const deck: FlashcardDeck = {
      id: deckId,
      clientId: deckId,
      title: normalizeDeckTitle(snapshot.title),
      description: normalizeDeckDescription(snapshot.description),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await this.records.commit([[DECKS_STORE, deck]], {
      entity: 'deck',
      type: 'deck.create',
      payload: {
        clientId: deck.clientId,
        title: deck.title,
        description: deck.description,
        createdAt: deck.createdAt,
        updatedAt: deck.updatedAt,
      },
    });

    for (const card of cards) {
      await this.records.commit([[CARDS_STORE, card]], {
        entity: 'card',
        type: 'card.create',
        payload: {
          clientId: card.clientId,
          deckId: card.deckId,
          kind: card.kind,
          front: card.front,
          back: card.back,
          createdAt: card.createdAt,
          updatedAt: card.updatedAt,
        },
      });
    }

    return deck;
  }

  // --- Review ---------------------------------------------------------------

  /**
   * Grades one card: FSRS runs here, so the queue works offline, and the card's
   * next state and the log row commit together with the intent that replays the
   * grade. The server re-schedules from its own copy; a divergence is settled by
   * the next pull's last-write-wins.
   */
  async recordReview(
    cardId: string,
    rating: FlashcardGrade,
    now: Date = new Date()
  ): Promise<{ card: Flashcard; review: FlashcardReview } | null> {
    const existing = await this.getCard(cardId);
    if (!existing || existing.deletedAt) return null;

    const { card: next, log } = scheduleReview(existing, rating, now);
    const reviewId = uuidv7();
    const review: FlashcardReview = {
      id: reviewId,
      clientId: reviewId,
      cardId,
      rating,
      stateBefore: log.stateBefore,
      stateAfter: log.stateAfter,
      elapsedDays: log.elapsedDays,
      scheduledDays: log.scheduledDays,
      stability: log.stability,
      difficulty: log.difficulty,
      reviewedAt: log.reviewedAt,
    };
    const card: Flashcard = { ...existing, ...next, updatedAt: log.reviewedAt };

    await this.records.commit(
      [
        [CARDS_STORE, card],
        [REVIEWS_STORE, review],
      ],
      {
        entity: 'review',
        type: 'review.record',
        payload: {
          clientId: reviewId,
          cardId,
          rating,
          reviewedAt: log.reviewedAt,
        },
      }
    );
    return { card, review };
  }

  async getReviews(cardId?: string): Promise<FlashcardReview[]> {
    const rows = await this.records.readAll<FlashcardReview>(REVIEWS_STORE);
    return cardId === undefined ? rows : rows.filter((review) => review.cardId === cardId);
  }

  // --- Bulk / lifecycle -----------------------------------------------------

  async getLocalData(): Promise<{
    decks: FlashcardDeck[];
    cards: Flashcard[];
    reviews: FlashcardReview[];
  }> {
    const [decks, cards, reviews] = await Promise.all([
      this.records.readAll<FlashcardDeck>(DECKS_STORE),
      this.records.readAll<Flashcard>(CARDS_STORE),
      this.records.readAll<FlashcardReview>(REVIEWS_STORE),
    ]);
    return { decks, cards, reviews };
  }

  // --- Server merge & guest claim -------------------------------------------

  async applySyncSnapshot(snapshot: FlashcardsSyncSnapshot): Promise<void> {
    await this.mergeServerPage(snapshot.decks, snapshot.cards);
    // The cursor is the server's watermark for the page it sent, not a verdict
    // on the merge (#2359). A row held back by a queued intent is a local write
    // that is authoritative until it flushes; the flush moves the row's
    // `server_updated_at` past this position, so the next pull delivers it
    // again. Withholding the cursor here pinned every later pull to the whole
    // snapshot instead.
    if (snapshot.cursor) await this.setSyncCursor(snapshot.cursor);
  }

  /** Merges a page into the store, leaving a row a queued intent owns alone. */
  private async mergeServerPage(
    serverDecks: readonly FlashcardDeck[],
    serverCards: readonly Flashcard[]
  ): Promise<void> {
    const [localDecks, localCards, outbox] = await Promise.all([
      this.records.readAll<FlashcardDeck>(DECKS_STORE),
      this.records.readAll<Flashcard>(CARDS_STORE),
      this.getOutbox(),
    ]);
    const pending = pendingClientIds(outbox);
    const deckByKey = new Map(localDecks.map((deck) => [deck.clientId, deck]));
    const cardByKey = new Map(localCards.map((card) => [card.clientId, card]));

    const writes: Array<[string, unknown]> = [];

    for (const deck of serverDecks) {
      // A queued local write is authoritative until it flushes (#313).
      if (pending.has(deck.clientId)) continue;
      const current = deckByKey.get(deck.clientId);
      if (!current || deck.updatedAt > current.updatedAt) {
        writes.push([DECKS_STORE, deck]);
      }
    }

    for (const card of serverCards) {
      if (pending.has(card.clientId)) continue;
      const current = cardByKey.get(card.clientId);
      if (!current || card.updatedAt > current.updatedAt) {
        writes.push([CARDS_STORE, card]);
      }
    }

    if (writes.length > 0) await this.records.commit(writes);
  }

  /**
   * Claims a guest store into this (signed-in) store (ADR-0259): every guest
   * deck is kept, a card whose text already exists in an account deck of the
   * same title is skipped, intents are re-homed, and only then is the guest
   * emptied.
   */
  async claimFrom(guest: FlashcardsLocalStore): Promise<void> {
    const [guestData, guestOutbox, localDecks, localCards, localReviews] = await Promise.all([
      guest.getLocalData(),
      guest.getOutbox(),
      this.records.readAll<FlashcardDeck>(DECKS_STORE),
      this.records.readAll<Flashcard>(CARDS_STORE),
      this.records.readAll<FlashcardReview>(REVIEWS_STORE),
    ]);

    const localDeckById = new Map(localDecks.map((deck) => [deck.clientId, deck]));
    const localCardById = new Map(localCards.map((card) => [card.clientId, card]));
    const localReviewIds = new Set(localReviews.map((review) => review.clientId));
    const decksByTitle = new Map<string, FlashcardDeck[]>();
    for (const deck of localDecks) {
      if (deck.deletedAt) continue;
      const list = decksByTitle.get(deck.title) ?? [];
      list.push(deck);
      decksByTitle.set(deck.title, list);
    }

    const guestDeckById = new Map(guestData.decks.map((deck) => [deck.clientId, deck]));
    const writes: Array<[string, unknown]> = [];
    const skippedCards = new Set<string>();

    for (const deck of guestData.decks) {
      const current = localDeckById.get(deck.clientId);
      if (!current || deck.updatedAt > current.updatedAt) writes.push([DECKS_STORE, deck]);
    }

    for (const card of guestData.cards) {
      const current = localCardById.get(card.clientId);
      const guestDeck = guestDeckById.get(card.deckId);
      const duplicates = guestDeck
        ? (decksByTitle.get(guestDeck.title) ?? []).some((deck) =>
            localCards.some(
              (local) =>
                local.deckId === deck.clientId &&
                !local.deletedAt &&
                local.kind === card.kind &&
                local.front === card.front &&
                local.back === card.back
            )
          )
        : false;

      if (duplicates && !card.deletedAt) {
        skippedCards.add(card.clientId);
        continue;
      }
      if (!current || card.updatedAt > current.updatedAt) {
        writes.push([CARDS_STORE, card]);
      }
    }

    for (const review of guestData.reviews) {
      if (skippedCards.has(review.cardId) || localReviewIds.has(review.clientId)) continue;
      writes.push([REVIEWS_STORE, review]);
    }

    for (const entry of guestOutbox) {
      if (entry.type === 'review.record') {
        const { cardId } = entry.payload as { cardId?: string };
        if (cardId && skippedCards.has(cardId)) continue;
      } else {
        const { clientId } = entry.payload as { clientId?: string };
        if (clientId && skippedCards.has(clientId)) continue;
      }
      // Drop `seq` so the account store assigns fresh, monotonic keys.
      const intent: NewOutboxEntry = { ...entry };
      delete (intent as Partial<OutboxEntry>).seq;
      writes.push([OUTBOX_STORE, intent]);
    }

    if (writes.length > 0) {
      const claimed = await this.records.commit(writes);
      // Absorb the guest only once its rows are actually here.
      if (!claimed) return;
    }
    await guest.clear();
  }

  // --- Outbox ---------------------------------------------------------------

  getOutbox(page?: OutboxPage): Promise<OutboxEntry[]> {
    return this.outbox.getOutbox(page);
  }

  removeOutbox(seq: number): Promise<void> {
    return this.outbox.removeOutbox(seq);
  }

  patchOutbox(seq: number, patch: Partial<OutboxEntry>): Promise<void> {
    return this.outbox.patchOutbox(seq, patch);
  }

  retryFailedOutbox(): Promise<void> {
    return this.outbox.retryFailedOutbox();
  }

  /** Retention (#1653, ADR-0273): the dead intents past their window. */
  discardDead(now: number): Promise<number> {
    return this.outbox.discardDead(now);
  }

  // --- Sync cursor ----------------------------------------------------------

  async getSyncCursor(): Promise<string | null> {
    const row = await this.records.getOne<{ key: string; value: string }>(
      META_STORE,
      SYNC_CURSOR_KEY
    );
    return row?.value ?? null;
  }

  async setSyncCursor(value: string): Promise<void> {
    await this.records.commit([[META_STORE, { key: SYNC_CURSOR_KEY, value }]]);
  }

  /** Empties every owned store. */
  async clear(): Promise<void> {
    await this.records.clear([DECKS_STORE, CARDS_STORE, REVIEWS_STORE, OUTBOX_STORE, META_STORE]);
  }
}

/** The local keys that currently have a queued intent. */
function pendingClientIds(outbox: OutboxEntry[]): Set<string> {
  const keys = new Set<string>();
  for (const entry of outbox) {
    // A pending review moves its card, so the card must not be overwritten by a
    // server row until the grade flushes.
    if (entry.entity === 'review') {
      const { cardId } = entry.payload as { cardId?: unknown };
      if (typeof cardId === 'string') keys.add(cardId);
      continue;
    }
    if (entry.entity !== 'deck' && entry.entity !== 'card') continue;
    const payload = (entry.payload ?? {}) as { clientId?: unknown };
    if (typeof payload.clientId === 'string') keys.add(payload.clientId);
  }
  return keys;
}
