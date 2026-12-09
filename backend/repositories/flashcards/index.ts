import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type {
  CardWrite,
  DeckWrite,
  FlashcardWriteMeta,
  FlashcardsRepository,
  ImportedCard,
  ImportedDeck,
  ReviewRecord,
} from '@/backend/repositories/flashcards/flashcards-repository';
import { guardRepositoryMethods } from '@/backend/shared/repository-error';
import type {
  Flashcard,
  FlashcardDeck,
  FlashcardsSyncSnapshot,
} from '@/shared/contracts/flashcards';

type DeckRow = Database['public']['Tables']['flashcard_decks']['Row'];
type CardRow = Database['public']['Tables']['flashcards']['Row'];

const nowIso = () => new Date().toISOString();

/**
 * One shape for an instant on both sides of the wire: a device writes
 * `toISOString()` (`Z`) and Postgres renders `+00:00`, so comparing the raw
 * strings would see a change on every pull.
 */
function instant(value: string): string {
  return new Date(value).toISOString();
}

/** True when the stored write is newer than the replayed one (ADR-0029). */
function storedIsNewer(stored: string | null, incoming: string | undefined): boolean {
  if (!stored || !incoming) return false;
  return new Date(stored).getTime() > new Date(incoming).getTime();
}

function toDeck(row: DeckRow): FlashcardDeck {
  return {
    id: row.id,
    clientId: row.client_id ?? row.id,
    title: row.title,
    description: row.description,
    createdAt: instant(row.created_at),
    updatedAt: instant(row.updated_at),
    deletedAt: row.deleted_at ? instant(row.deleted_at) : null,
  };
}

function toCard(row: CardRow): Flashcard {
  return {
    id: row.id,
    clientId: row.client_id ?? row.id,
    deckId: row.deck_id,
    kind: row.kind as Flashcard['kind'],
    front: row.front,
    back: row.back,
    state: row.state as Flashcard['state'],
    dueAt: row.due_at ? instant(row.due_at) : null,
    stability: row.stability,
    difficulty: row.difficulty,
    scheduledDays: row.scheduled_days,
    learningSteps: row.learning_steps,
    reps: row.reps,
    lapses: row.lapses,
    lastReviewedAt: row.last_reviewed_at ? instant(row.last_reviewed_at) : null,
    createdAt: instant(row.created_at),
    updatedAt: instant(row.updated_at),
    deletedAt: row.deleted_at ? instant(row.deleted_at) : null,
  };
}

/**
 * The import transaction's answer, checked before it reaches the caller: the
 * function returns `jsonb`, so the shape is asserted once here rather than
 * trusted through three layers.
 */
function importedDeck(value: unknown): ImportedDeck {
  const row = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const { deckId, title, cards } = row;
  if (typeof deckId !== 'string' || typeof title !== 'string') {
    throw new Error('the import answered without a deck');
  }
  if (typeof cards !== 'number' || !Number.isInteger(cards) || cards < 0) {
    throw new Error('the import answered without a card count');
  }
  return { deckId, title, cards, replayed: row.replayed === true };
}

/** The pull's cursor: the newest stamp across both tables, or the one it started from. */
function newestCursor(
  stamps: Array<string | null | undefined>,
  since?: string | null
): string | null {
  let cursor = since ?? null;
  for (const stamp of stamps) {
    if (typeof stamp === 'string' && (cursor === null || stamp > cursor)) cursor = stamp;
  }
  return cursor;
}

export function createFlashcardsRepository(
  supabase: SupabaseClient<Database>
): FlashcardsRepository {
  // Local reads, not `this`: `guardRepositoryMethods` wraps each method as a
  // bare call, so a method that reached through `this` would find nothing.
  async function readDeck(userId: string, id: string): Promise<FlashcardDeck | null> {
    const { data, error } = await supabase
      .from('flashcard_decks')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toDeck(data as DeckRow) : null;
  }

  async function readCard(userId: string, id: string): Promise<Flashcard | null> {
    const { data, error } = await supabase
      .from('flashcards')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toCard(data as CardRow) : null;
  }

  return guardRepositoryMethods<FlashcardsRepository>({
    async getSyncSnapshot(userId: string, since?: string | null): Promise<FlashcardsSyncSnapshot> {
      let deckQuery = supabase.from('flashcard_decks').select('*').eq('user_id', userId);
      let cardQuery = supabase.from('flashcards').select('*').eq('user_id', userId);
      if (since) {
        deckQuery = deckQuery.gt('server_updated_at', since);
        cardQuery = cardQuery.gt('server_updated_at', since);
      }

      // Deliberately unfiltered by `deleted_at`: a tombstone is the only way
      // another device learns the row is gone.
      const [decks, cards] = await Promise.all([deckQuery, cardQuery]);
      if (decks.error) throw new Error(decks.error.message);
      if (cards.error) throw new Error(cards.error.message);

      const deckRows = (decks.data ?? []) as DeckRow[];
      const cardRows = (cards.data ?? []) as CardRow[];
      return {
        decks: deckRows.map(toDeck),
        cards: cardRows.map(toCard),
        cursor: newestCursor(
          [
            ...deckRows.map((row) => row.server_updated_at),
            ...cardRows.map((row) => row.server_updated_at),
          ],
          since
        ),
      };
    },

    async getDeck(userId: string, id: string): Promise<FlashcardDeck | null> {
      return readDeck(userId, id);
    },

    async getCard(userId: string, id: string): Promise<Flashcard | null> {
      return readCard(userId, id);
    },

    async saveDeck(
      userId: string,
      id: string,
      write: DeckWrite,
      meta?: FlashcardWriteMeta
    ): Promise<void> {
      const { data: existing, error: readError } = await supabase
        .from('flashcard_decks')
        .select('id, created_at, updated_at')
        .eq('user_id', userId)
        .eq('id', id)
        .maybeSingle();
      if (readError) throw new Error(readError.message);

      const stored = existing as Pick<DeckRow, 'created_at' | 'updated_at'> | null;
      if (stored && storedIsNewer(stored.updated_at, meta?.updatedAt)) return;

      const stamp = meta?.updatedAt ?? nowIso();
      const { error } = await supabase.from('flashcard_decks').upsert(
        {
          id,
          user_id: userId,
          client_id: meta?.clientId ?? id,
          title: write.title,
          description: write.description,
          created_at: write.createdAt ?? stored?.created_at ?? stamp,
          updated_at: stamp,
        },
        { onConflict: 'id' }
      );
      if (error) throw new Error(error.message);
    },

    async deleteDeck(userId: string, id: string, meta?: FlashcardWriteMeta): Promise<void> {
      const { data: existing, error: readError } = await supabase
        .from('flashcard_decks')
        .select('id, updated_at, deleted_at')
        .eq('user_id', userId)
        .eq('id', id)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!existing) return;

      const stored = existing as Pick<DeckRow, 'updated_at' | 'deleted_at'>;
      if (storedIsNewer(stored.updated_at, meta?.updatedAt)) return;

      const stamp = meta?.updatedAt ?? nowIso();
      const { error } = await supabase
        .from('flashcard_decks')
        .update({ deleted_at: stored.deleted_at ?? stamp, updated_at: stamp })
        .eq('id', id)
        .eq('user_id', userId);
      if (error) throw new Error(error.message);

      // The deck's cards go with it, so the card slots are freed and no device
      // keeps a review queue for a deck that no longer exists.
      const { error: cardsError } = await supabase
        .from('flashcards')
        .update({ deleted_at: stamp, updated_at: stamp })
        .eq('deck_id', id)
        .eq('user_id', userId)
        .is('deleted_at', null);
      if (cardsError) throw new Error(cardsError.message);
    },

    async saveCard(
      userId: string,
      id: string,
      write: CardWrite,
      meta?: FlashcardWriteMeta
    ): Promise<void> {
      const { data: existing, error: readError } = await supabase
        .from('flashcards')
        .select('id, created_at, updated_at')
        .eq('user_id', userId)
        .eq('id', id)
        .maybeSingle();
      if (readError) throw new Error(readError.message);

      const stored = existing as Pick<CardRow, 'created_at' | 'updated_at'> | null;
      if (stored && storedIsNewer(stored.updated_at, meta?.updatedAt)) return;

      const stamp = meta?.updatedAt ?? nowIso();
      const { error } = await supabase.from('flashcards').upsert(
        {
          id,
          user_id: userId,
          deck_id: write.deckId,
          client_id: meta?.clientId ?? id,
          kind: write.kind,
          front: write.front,
          back: write.back,
          created_at: write.createdAt ?? stored?.created_at ?? stamp,
          updated_at: stamp,
        },
        { onConflict: 'id' }
      );
      if (error) throw new Error(error.message);
    },

    async deleteCard(userId: string, id: string, meta?: FlashcardWriteMeta): Promise<void> {
      const { data: existing, error: readError } = await supabase
        .from('flashcards')
        .select('id, updated_at, deleted_at')
        .eq('user_id', userId)
        .eq('id', id)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!existing) return;

      const stored = existing as Pick<CardRow, 'updated_at' | 'deleted_at'>;
      if (storedIsNewer(stored.updated_at, meta?.updatedAt)) return;

      const stamp = meta?.updatedAt ?? nowIso();
      const { error } = await supabase
        .from('flashcards')
        .update({ deleted_at: stored.deleted_at ?? stamp, updated_at: stamp })
        .eq('id', id)
        .eq('user_id', userId);
      if (error) throw new Error(error.message);
    },

    async importDeck(
      userId: string,
      deck: { id: string; title: string },
      cards: readonly ImportedCard[]
    ): Promise<ImportedDeck> {
      const { data, error } = await supabase.rpc('import_flashcard_deck', {
        p_user_id: userId,
        p_deck_id: deck.id,
        p_title: deck.title,
        p_cards: cards.map((card) => ({
          kind: card.kind,
          front: card.front,
          back: card.back,
        })),
      });
      if (error) throw new Error(error.message);
      return importedDeck(data);
    },

    async recordReview(userId: string, cardId: string, review: ReviewRecord): Promise<boolean> {
      const { data, error } = await supabase.rpc('record_flashcard_review', {
        p_user_id: userId,
        p_review_id: review.reviewId,
        p_card_id: cardId,
        p_rating: review.rating,
        p_state_before: review.stateBefore,
        p_state_after: review.stateAfter,
        p_elapsed_days: review.elapsedDays,
        p_scheduled_days: review.scheduledDays,
        p_stability: review.stability ?? 0,
        p_difficulty: review.difficulty ?? 0,
        p_due_at: review.dueAt,
        p_reps: review.reps,
        p_lapses: review.lapses,
        p_learning_steps: review.learningSteps,
        p_last_reviewed_at: review.lastReviewedAt,
        p_reviewed_at: review.reviewedAt,
      });
      if (error) throw new Error(error.message);
      return data === true;
    },
  });
}
