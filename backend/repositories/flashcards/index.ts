import { randomBytes } from 'node:crypto';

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
import {
  afterSyncPosition,
  encodeSyncCursor,
  positionFor,
  type SyncCursor,
} from '@/backend/shared/sync-page';
import { SYNC_PAGE_SIZE } from '@/shared/contracts/sync-page';
import {
  CopiedDeckSchema,
  DeckSharePreviewSchema,
  type CopiedDeck,
  type DeckShare,
  type DeckSharePreview,
  type Flashcard,
  type FlashcardDeck,
  type FlashcardsSyncSnapshot,
} from '@/shared/contracts/flashcards';

type DeckRow = Database['public']['Tables']['flashcard_decks']['Row'];
type CardRow = Database['public']['Tables']['flashcards']['Row'];
type ShareRow = Database['public']['Tables']['deck_shares']['Row'];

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

/** A link as the owner's dialog reads it; the row's stamp is the snapshot time. */
function toShare(row: Pick<ShareRow, 'token' | 'created_at'>): DeckShare {
  return { token: row.token, createdAt: instant(row.created_at) };
}

/**
 * The preview RPC answers `jsonb`; the public page renders it, so the shape is
 * asserted once here rather than trusted through the page.
 */
function previewResult(value: unknown): DeckSharePreview | null {
  if (value === null || value === undefined) return null;
  const parsed = DeckSharePreviewSchema.safeParse(value);
  if (!parsed.success) throw new Error('the share preview answered in an unknown shape');
  return { ...parsed.data, createdAt: instant(parsed.data.createdAt) };
}

/** The copy RPC answers `jsonb`; a null body is a revoked or unknown token. */
function copyResult(value: unknown): CopiedDeck | null {
  if (value === null || value === undefined) return null;
  const parsed = CopiedDeckSchema.safeParse(value);
  if (!parsed.success) throw new Error('the share copy answered in an unknown shape');
  return parsed.data;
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
    async getSyncSnapshot(
      userId: string,
      cursor?: SyncCursor | null
    ): Promise<FlashcardsSyncSnapshot> {
      const deckAt = cursor ? positionFor(cursor, 'flashcard_decks') : null;
      const cardAt = cursor ? positionFor(cursor, 'flashcards') : null;

      let deckQuery = supabase.from('flashcard_decks').select('*').eq('user_id', userId);
      let cardQuery = supabase.from('flashcards').select('*').eq('user_id', userId);
      if (deckAt) deckQuery = deckQuery.or(afterSyncPosition(deckAt));
      if (cardAt) cardQuery = cardQuery.or(afterSyncPosition(cardAt));

      // Deliberately unfiltered by `deleted_at`: a tombstone is the only way
      // another device learns the row is gone. One row past the page is asked
      // for so the extra row answers "there is another page" without a count.
      const [decks, cards] = await Promise.all([
        deckQuery
          .order('server_updated_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(SYNC_PAGE_SIZE + 1),
        cardQuery
          .order('server_updated_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(SYNC_PAGE_SIZE + 1),
      ]);
      if (decks.error) throw new Error(decks.error.message);
      if (cards.error) throw new Error(cards.error.message);

      const deckRows = (decks.data ?? []) as DeckRow[];
      const cardRows = (cards.data ?? []) as CardRow[];
      const deckPage = deckRows.slice(0, SYNC_PAGE_SIZE);
      const cardPage = cardRows.slice(0, SYNC_PAGE_SIZE);
      const lastDeck = deckPage.at(-1);
      const lastCard = cardPage.at(-1);

      return {
        decks: deckPage.map(toDeck),
        cards: cardPage.map(toCard),
        hasMore: deckRows.length > SYNC_PAGE_SIZE || cardRows.length > SYNC_PAGE_SIZE,
        // A table whose page held no row keeps the position it resumed from, so
        // the next page asks after the same place rather than starting over.
        cursor: encodeSyncCursor({
          flashcard_decks: lastDeck
            ? { stamp: lastDeck.server_updated_at, id: lastDeck.id }
            : deckAt,
          flashcards: lastCard ? { stamp: lastCard.server_updated_at, id: lastCard.id } : cardAt,
        }),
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

    async getDeckShare(userId: string, deckId: string): Promise<DeckShare | null> {
      const { data, error } = await supabase
        .from('deck_shares')
        .select('token, created_at')
        .eq('user_id', userId)
        .eq('deck_id', deckId)
        .is('revoked_at', null)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? toShare(data) : null;
    },

    async saveDeckShare(userId: string, deckId: string): Promise<DeckShare | null> {
      // 24 random bytes as base64url: 32 URL-safe characters, unguessable.
      const token = randomBytes(24).toString('base64url');
      const { data, error } = await supabase.rpc('save_deck_share', {
        p_user_id: userId,
        p_deck_id: deckId,
        p_token: token,
      });
      if (error) throw new Error(error.message);
      if (!data || typeof data !== 'object') return null;
      const row = data as { token?: unknown; createdAt?: unknown };
      if (typeof row.token !== 'string' || typeof row.createdAt !== 'string') {
        throw new Error('the share answered without a token');
      }
      return { token: row.token, createdAt: instant(row.createdAt) };
    },

    async revokeDeckShare(userId: string, token: string): Promise<boolean> {
      // The snapshot is wiped in the same write: a revoked token must hold
      // nothing, not merely refuse to serve it.
      const { data, error } = await supabase
        .from('deck_shares')
        .update({
          revoked_at: nowIso(),
          cards: [],
          title: '',
          description: '',
          card_count: 0,
        })
        .eq('user_id', userId)
        .eq('token', token)
        .is('revoked_at', null)
        .select('id');
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },

    async getDeckSharePreview(token: string): Promise<DeckSharePreview | null> {
      const { data, error } = await supabase.rpc('deck_share_preview', { p_token: token });
      if (error) throw new Error(error.message);
      return previewResult(data);
    },

    async copyDeckShare(userId: string, token: string): Promise<CopiedDeck | null> {
      // The transaction is the function's; the caller is the session, so the
      // ceiling trigger prices the copy against the receiver's own plan.
      const { data, error } = await supabase.rpc('copy_deck_share', {
        p_user_id: userId,
        p_token: token,
      });
      if (error) throw new Error(error.message);
      return copyResult(data);
    },
  });
}
