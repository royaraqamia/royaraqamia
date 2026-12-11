import type { SyncCursor } from '@/backend/shared/sync-page';
import type {
  CopiedDeck,
  DeckShare,
  DeckSharePreview,
  FlashcardDeck,
  Flashcard,
  FlashcardGrade,
  FlashcardsSyncSnapshot,
} from '@/shared/contracts/flashcards';

/**
 * The client's half of an owned write (ADR-0029): `clientId` is the id the
 * device minted, `updatedAt` the write time last-write-wins compares. A
 * non-replayed write (a first sign-in push) has no queue behind it, so both are
 * optional.
 */
export interface FlashcardWriteMeta {
  clientId?: string | null;
  updatedAt?: string;
}

export interface DeckWrite {
  title: string;
  description: string;
  createdAt?: string;
}

/** Content only: scheduling is the review path's job and is never clobbered. */
export interface CardWrite {
  deckId: string;
  kind: Flashcard['kind'];
  front: string;
  back: string;
  createdAt?: string;
}

/** One card an import writes; its content only, exactly as `CardWrite` holds it. */
export type ImportedCard = Pick<CardWrite, 'kind' | 'front' | 'back'>;

/** What the import transaction wrote, and whether it wrote anything at all. */
export interface ImportedDeck {
  deckId: string;
  title: string;
  cards: number;
  /** True when this deck id had already landed, so nothing was written now. */
  replayed: boolean;
}

/** What a review appends to the log and writes onto the card. */
export interface ReviewRecord {
  reviewId: string;
  rating: FlashcardGrade;
  stateBefore: Flashcard['state'];
  stateAfter: Flashcard['state'];
  elapsedDays: number;
  scheduledDays: number;
  stability: number | null;
  difficulty: number | null;
  dueAt: string;
  reps: number;
  lapses: number;
  learningSteps: number;
  lastReviewedAt: string;
  reviewedAt: string;
}

/**
 * Flashcards' server half (ADR-0259).
 *
 * A deck and a card are identified by the client-minted id, so every write is an
 * idempotent upsert against that key, never an insert of a new identity. A
 * delete is a tombstone; deleting a deck tombstones its live cards in the same
 * call, so the free slot and the vanished deck agree. A review is one
 * transaction in Postgres: the log row decides whether the card moves, which is
 * what makes a replayed grade a no-op.
 */
export interface FlashcardsRepository {
  /**
   * One bounded page of owned decks and cards, tombstones included, after the
   * device's cursor — ordered by `(server_updated_at, id)` so the next page
   * resumes exactly where this one stopped (#2359).
   */
  getSyncSnapshot(userId: string, cursor?: SyncCursor | null): Promise<FlashcardsSyncSnapshot>;

  /** One deck, tombstone included — the fact the cap check needs (ADR-0075). */
  getDeck(userId: string, id: string): Promise<FlashcardDeck | null>;
  /** One card, tombstone included. */
  getCard(userId: string, id: string): Promise<Flashcard | null>;

  /** Creates or edits a deck; an older replay is dropped, not applied. */
  saveDeck(userId: string, id: string, write: DeckWrite, meta?: FlashcardWriteMeta): Promise<void>;
  /** Tombstones a deck and its live cards; an older replay is dropped. */
  deleteDeck(userId: string, id: string, meta?: FlashcardWriteMeta): Promise<void>;

  /** Creates or edits a card's content; an older replay is dropped. */
  saveCard(userId: string, id: string, write: CardWrite, meta?: FlashcardWriteMeta): Promise<void>;
  /** Tombstones a card; an older replay is dropped. */
  deleteCard(userId: string, id: string, meta?: FlashcardWriteMeta): Promise<void>;

  /**
   * Writes one imported deck and its cards in one transaction (ADR-0259). The
   * deck id is the device's, so a retried upload finds its own deck and writes
   * nothing; the ceiling trigger is what refuses a batch over the plan.
   */
  importDeck(
    userId: string,
    deck: { id: string; title: string },
    cards: readonly ImportedCard[]
  ): Promise<ImportedDeck>;

  /**
   * Records one grade and moves its card in one transaction. Answers false when
   * the review id was already recorded, so the caller can tell a replay from a
   * first write.
   */
  recordReview(userId: string, cardId: string, review: ReviewRecord): Promise<boolean>;

  /** The owner's live link for one deck, or null when it has none. */
  getDeckShare(userId: string, deckId: string): Promise<DeckShare | null>;

  /**
   * Writes the deck's content under a fresh token, replacing the deck's previous
   * link (one row per deck). Null when the deck is not the caller's.
   */
  saveDeckShare(userId: string, deckId: string): Promise<DeckShare | null>;

  /**
   * Revokes one link and wipes its snapshot, so the token answers 404 and holds
   * nothing. Answers false when the token is unknown, not the caller's, or
   * already revoked.
   */
  revokeDeckShare(userId: string, token: string): Promise<boolean>;

  /** The snapshot behind a live token, or null when it is unknown or revoked. */
  getDeckSharePreview(token: string): Promise<DeckSharePreview | null>;

  /** Copies a live link into the caller's account in one transaction. */
  copyDeckShare(userId: string, token: string): Promise<CopiedDeck | null>;
}
