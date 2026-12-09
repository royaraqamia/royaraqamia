import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createFlashcardsRepository } from '@/backend/repositories/flashcards';

/**
 * The import's one database call.
 *
 * The transaction itself is Postgres' (`import_flashcard_deck`); what this layer
 * owns is the shape it hands over and the answer it trusts, so those are what
 * this test measures.
 */
function clientWith(answer: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(answer);
  return { client: { rpc } as unknown as SupabaseClient<Database>, rpc };
}

describe('importDeck', () => {
  it('sends the deck id, its title and every card to the transaction', async () => {
    const { client, rpc } = clientWith({
      data: { deckId: 'deck-1', title: 'مراجعة', cards: 2, replayed: false },
      error: null,
    });

    const repository = createFlashcardsRepository(client);
    const written = await repository.importDeck('user-1', { id: 'deck-1', title: 'مراجعة' }, [
      { kind: 'basic', front: 'سؤال', back: 'جواب' },
      { kind: 'cloze', front: '{{c1::دمشق}} عاصمة', back: '' },
    ]);

    expect(rpc).toHaveBeenCalledWith('import_flashcard_deck', {
      p_user_id: 'user-1',
      p_deck_id: 'deck-1',
      p_title: 'مراجعة',
      p_cards: [
        { kind: 'basic', front: 'سؤال', back: 'جواب' },
        { kind: 'cloze', front: '{{c1::دمشق}} عاصمة', back: '' },
      ],
    });
    expect(written).toEqual({ deckId: 'deck-1', title: 'مراجعة', cards: 2, replayed: false });
  });

  it('reports a replay as a replay', async () => {
    const { client } = clientWith({
      data: { deckId: 'deck-1', title: 'مراجعة', cards: 994, replayed: true },
      error: null,
    });

    const written = await createFlashcardsRepository(client).importDeck(
      'user-1',
      { id: 'deck-1', title: 'مراجعة' },
      [{ kind: 'basic', front: 'سؤال', back: 'جواب' }]
    );

    expect(written.replayed).toBe(true);
    expect(written.cards).toBe(994);
  });

  it('refuses an answer that is not a deck', async () => {
    const { client } = clientWith({ data: { cards: 'two' }, error: null });

    const failure = await createFlashcardsRepository(client)
      .importDeck('user-1', { id: 'deck-1', title: 'مراجعة' }, [
        { kind: 'basic', front: 'سؤال', back: 'جواب' },
      ])
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).cause).toMatchObject({
      message: 'the import answered without a deck',
    });
  });

  it('raises the transaction refusal as itself', async () => {
    const { client } = clientWith({
      data: null,
      error: { message: 'بلغت الحد الأقصى' },
    });

    await expect(
      createFlashcardsRepository(client).importDeck('user-1', { id: 'deck-1', title: 'مراجعة' }, [
        { kind: 'basic', front: 'سؤال', back: 'جواب' },
      ])
    ).rejects.toThrow('Repository operation failed: importDeck');
  });
});
