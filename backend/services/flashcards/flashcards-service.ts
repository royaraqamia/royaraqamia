import type { SyncCursor } from '@/backend/shared/sync-page';
import type {
  CardWrite,
  DeckWrite,
  FlashcardsRepository,
  FlashcardWriteMeta,
  ImportedCard,
} from '@/backend/repositories/flashcards/flashcards-repository';
import type { CopiedDeck, DeckShare, DeckSharePreview } from '@/shared/contracts/flashcards';
import { scheduleReview } from '@/shared/flashcards/fsrs';

/**
 * The server half of Flashcards' sync (ADR-0259).
 *
 * A deck and a card are single-owner rows identified by the id the device
 * minted, so there is no rule here beyond the idempotent upsert the repository
 * owns. The one piece of product logic is the review: the server reads its own
 * copy of the card, runs the same FSRS module the device runs, and records the
 * result in one transaction. A device's payload never carries the next state,
 * so a replayed grade cannot apply a stale interval.
 */
export class FlashcardsService {
  constructor(private readonly repository: FlashcardsRepository) {}

  getSyncSnapshot(userId: string, cursor?: SyncCursor | null) {
    return this.repository.getSyncSnapshot(userId, cursor);
  }

  getDeck(userId: string, id: string) {
    return this.repository.getDeck(userId, id);
  }

  getCard(userId: string, id: string) {
    return this.repository.getCard(userId, id);
  }

  saveDeck(userId: string, id: string, write: DeckWrite, meta?: FlashcardWriteMeta) {
    return this.repository.saveDeck(userId, id, write, meta);
  }

  deleteDeck(userId: string, id: string, meta?: FlashcardWriteMeta) {
    return this.repository.deleteDeck(userId, id, meta);
  }

  saveCard(userId: string, id: string, write: CardWrite, meta?: FlashcardWriteMeta) {
    return this.repository.saveCard(userId, id, write, meta);
  }

  deleteCard(userId: string, id: string, meta?: FlashcardWriteMeta) {
    return this.repository.deleteCard(userId, id, meta);
  }

  /**
   * Writes one imported deck and its cards.
   *
   * The transaction is the repository's (`import_flashcard_deck`): the deck and
   * every card land together or not at all, and a deck id that already landed
   * writes nothing. The caller has already refused an import over the ceiling.
   */
  importDeck(userId: string, deckId: string, title: string, cards: readonly ImportedCard[]) {
    return this.repository.importDeck(userId, { id: deckId, title }, cards);
  }

  /**
   * Grades one card.
   *
   * Answers `null` when the card is missing or deleted (the controller answers
   * 404), `false` when this review id was already recorded (a replay), and
   * `true` when the grade moved the card.
   */
  async recordReview(
    userId: string,
    input: { clientId: string; cardId: string; rating: 1 | 2 | 3 | 4; reviewedAt?: string }
  ): Promise<boolean | null> {
    const card = await this.repository.getCard(userId, input.cardId);
    if (!card || card.deletedAt) return null;

    const reviewedAt = input.reviewedAt ? new Date(input.reviewedAt) : new Date();
    const { card: next, log } = scheduleReview(card, input.rating, reviewedAt);

    return this.repository.recordReview(userId, card.id, {
      reviewId: input.clientId,
      rating: log.rating,
      stateBefore: log.stateBefore,
      stateAfter: log.stateAfter,
      elapsedDays: log.elapsedDays,
      scheduledDays: log.scheduledDays,
      stability: log.stability,
      difficulty: log.difficulty,
      dueAt: next.dueAt,
      reps: next.reps,
      lapses: next.lapses,
      learningSteps: next.learningSteps,
      lastReviewedAt: next.lastReviewedAt,
      reviewedAt: log.reviewedAt,
    });
  }

  /** The owner's live link for one deck, or null when the deck has none. */
  getDeckShare(userId: string, deckId: string): Promise<DeckShare | null> {
    return this.repository.getDeckShare(userId, deckId);
  }

  /**
   * Snapshots one of the caller's decks under a fresh token (ADR-0259).
   *
   * Answers null when the deck is missing, deleted or not the caller's; the
   * repository's transaction re-reads it, so the snapshot is the server's own
   * copy at this moment and never a payload the device supplied.
   */
  async createDeckShare(userId: string, deckId: string): Promise<DeckShare | null> {
    const deck = await this.repository.getDeck(userId, deckId);
    if (!deck || deck.deletedAt) return null;
    return this.repository.saveDeckShare(userId, deckId);
  }

  /** Revokes one link; false when it is unknown, not the caller's, or already revoked. */
  revokeDeckShare(userId: string, token: string): Promise<boolean> {
    return this.repository.revokeDeckShare(userId, token);
  }

  /** The public projection behind a live token — no owner, snapshot only. */
  getSharePreview(token: string): Promise<DeckSharePreview | null> {
    return this.repository.getDeckSharePreview(token);
  }

  /** Copies a live link into the caller's account in one transaction. */
  copyShare(userId: string, token: string): Promise<CopiedDeck | null> {
    return this.repository.copyDeckShare(userId, token);
  }
}
