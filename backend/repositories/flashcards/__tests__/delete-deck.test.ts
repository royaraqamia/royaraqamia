import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createFlashcardsRepository } from '@/backend/repositories/flashcards';

interface Result {
  data: unknown;
  error: unknown;
}

interface Call {
  table: string;
  columns?: string;
}

/** PostgREST-shaped fake: one builder per table, answering by selected columns. */
class Builder {
  private readonly log: string[] = [];

  constructor(
    private readonly table: string,
    private readonly calls: string[],
    private readonly answer: (call: Call) => Result
  ) {}

  private record(op: string) {
    this.log.push(op);
    this.calls.push(`${this.table}:${op}`);
    return this;
  }

  select(columns = '') {
    return this.record(`select ${columns}`);
  }
  eq(column: string, value: unknown) {
    return this.record(`eq ${column}=${String(value)}`);
  }
  gt(column: string, value: unknown) {
    return this.record(`gt ${column}=${String(value)}`);
  }
  is(column: string, value: unknown) {
    return this.record(`is ${column}=${String(value)}`);
  }
  update(row: unknown) {
    return this.record(`update ${JSON.stringify(row)}`);
  }
  upsert(row: unknown) {
    return this.record(`upsert ${JSON.stringify(row)}`);
  }

  private resolve(): Result {
    const columns = this.log.find((entry) => entry.startsWith('select '))?.slice('select '.length);
    return this.answer({ table: this.table, columns });
  }

  maybeSingle() {
    this.record('maybeSingle');
    return Promise.resolve(this.resolve());
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.resolve()).then(onfulfilled, onrejected);
  }
}

function makeClient(answer: (call: Call) => Result = () => ({ data: null, error: null })) {
  const calls: string[] = [];
  const from = vi.fn((table: string) => new Builder(table, calls, answer) as unknown);
  return { client: { from } as unknown as SupabaseClient<Database>, calls };
}

const DECK_ID = '11111111-1111-7111-8111-111111111111';
const CARD_ID = '22222222-2222-7222-8222-222222222222';

const storedDeck = (updatedAt: string) => ({
  data: { id: DECK_ID, updated_at: updatedAt, deleted_at: null },
  error: null,
});

function calledUpdate(calls: string[], table: string) {
  const call = calls.find((entry) => entry.startsWith(`${table}:update`));
  return call ? JSON.parse(call.slice(`${table}:update `.length)) : null;
}

function calledUpsert(calls: string[], table: string) {
  const call = calls.find((entry) => entry.startsWith(`${table}:upsert`));
  return call ? JSON.parse(call.slice(`${table}:upsert `.length)) : null;
}

describe('deleteDeck', () => {
  it('drops a delete older than the stored deck', async () => {
    const { client, calls } = makeClient(() => storedDeck('2026-12-09T10:00:00.000Z'));
    const repo = createFlashcardsRepository(client);

    await repo.deleteDeck('u-1', DECK_ID, { updatedAt: '2026-12-09T09:00:00.000Z' });

    expect(calls.some((call) => call.startsWith('flashcard_decks:update'))).toBe(false);
    expect(calls.some((call) => call.startsWith('flashcards:update'))).toBe(false);
  });

  it('tombstones the deck and its live cards with the device time', async () => {
    const { client, calls } = makeClient(() => storedDeck('2026-12-09T09:00:00.000Z'));
    const repo = createFlashcardsRepository(client);

    await repo.deleteDeck('u-1', DECK_ID, { updatedAt: '2026-12-09T10:00:00.000Z' });

    expect(calledUpdate(calls, 'flashcard_decks')).toEqual({
      deleted_at: '2026-12-09T10:00:00.000Z',
      updated_at: '2026-12-09T10:00:00.000Z',
    });
    expect(calledUpdate(calls, 'flashcards')).toEqual({
      deleted_at: '2026-12-09T10:00:00.000Z',
      updated_at: '2026-12-09T10:00:00.000Z',
    });
    expect(calls).toContain(`flashcard_decks:eq id=${DECK_ID}`);
    expect(calls).toContain('flashcards:eq deck_id=' + DECK_ID);
    expect(calls).toContain('flashcards:is deleted_at=null');
  });

  it('is a no-op for a deck that never reached the server', async () => {
    const { client, calls } = makeClient(() => ({ data: null, error: null }));
    const repo = createFlashcardsRepository(client);

    await expect(repo.deleteDeck('u-1', DECK_ID)).resolves.toBeUndefined();

    expect(calls.some((call) => call.includes(':update'))).toBe(false);
  });
});

describe('saveCard', () => {
  it('writes content without touching the scheduling fields', async () => {
    const { client, calls } = makeClient(() => ({
      data: {
        id: CARD_ID,
        created_at: '2026-12-09T09:00:00.000Z',
        updated_at: '2026-12-09T09:00:00.000Z',
      },
      error: null,
    }));
    const repo = createFlashcardsRepository(client);

    await repo.saveCard('u-1', CARD_ID, {
      deckId: DECK_ID,
      kind: 'basic',
      front: 'سؤال',
      back: 'جواب',
    });

    const row = calledUpsert(calls, 'flashcards');
    expect(row).toMatchObject({ id: CARD_ID, deck_id: DECK_ID, front: 'سؤال', back: 'جواب' });
    expect(row).not.toHaveProperty('state');
    expect(row).not.toHaveProperty('due_at');
    expect(row).not.toHaveProperty('stability');
    expect(row).not.toHaveProperty('reps');
  });
});
