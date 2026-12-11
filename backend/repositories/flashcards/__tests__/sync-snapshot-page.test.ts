import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createFlashcardsRepository } from '@/backend/repositories/flashcards';
import { decodeSyncCursor } from '@/backend/shared/sync-page';
import { SYNC_PAGE_SIZE } from '@/shared/contracts/sync-page';

type Row = Record<string, unknown>;

interface Result {
  data: unknown;
  error: unknown;
}

/**
 * A PostgREST-shaped fake that implements the keyset the pull writes: a page is
 * "rows after this `(server_updated_at, id)` position, in that order, up to the
 * limit". Without that it could only echo fixtures back, and the test whose
 * point is that page two starts after page one would prove nothing.
 */
class Builder {
  private userId: string | null = null;
  private after: Array<{ stamp: string; id: string | null }> = [];
  private orderBy: Array<[column: string, ascending: boolean]> = [];
  private take: number | null = null;

  constructor(
    private readonly table: string,
    private readonly calls: string[],
    private readonly result: () => Result
  ) {}

  select(columns?: string) {
    this.calls.push(`${this.table}:select ${columns ?? ''}`);
    return this;
  }

  eq(column: string, value: unknown) {
    if (column === 'user_id') this.userId = String(value);
    this.calls.push(`${this.table}:eq ${column}=${String(value)}`);
    return this;
  }

  or(expression: string) {
    this.calls.push(`${this.table}:or ${expression}`);
    const [afterStamp, afterId] = expression.split(',and(') as [string, string | undefined];
    const stamp = afterStamp.replace('server_updated_at.gt.', '');
    const id = afterId
      ? afterId.replace(/^server_updated_at\.eq\..*,id\.gt\./, '').replace(/\)$/, '')
      : null;
    this.after.push({ stamp, id });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy.push([column, options?.ascending ?? true]);
    return this;
  }

  limit(count: number) {
    this.take = count;
    this.calls.push(`${this.table}:limit ${count}`);
    return this;
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    const result = this.result();
    let rows = Array.isArray(result.data) ? [...(result.data as Row[])] : [];

    if (this.userId !== null) rows = rows.filter((row) => row.user_id === this.userId);
    for (const { stamp, id } of this.after) {
      rows = rows.filter((row) => {
        const rowStamp = String(row.server_updated_at);
        if (rowStamp > stamp) return true;
        if (rowStamp < stamp) return false;
        return id === null ? false : String(row.id) > id;
      });
    }
    for (const [column, ascending] of [...this.orderBy].reverse()) {
      rows.sort((left, right) => {
        const a = String(left[column] ?? '');
        const b = String(right[column] ?? '');
        return ascending ? a.localeCompare(b) : b.localeCompare(a);
      });
    }
    if (this.take !== null) rows = rows.slice(0, this.take);

    return Promise.resolve({ ...result, data: rows }).then(onfulfilled, onrejected);
  }
}

function makeClient(tables: Record<string, Result>) {
  const calls: string[] = [];
  const from = (table: string) =>
    new Builder(table, calls, () => tables[table] ?? { data: [], error: null });
  return { client: { from } as unknown as SupabaseClient<Database>, calls };
}

const STAMP = '2026-12-01T08:00:00.123456+00:00';

function deckRow(overrides: Partial<Row> = {}): Row {
  return {
    id: '11111111-1111-7111-8111-111111111111',
    client_id: '11111111-1111-7111-8111-111111111111',
    user_id: 'u-1',
    title: 'الحفظ',
    description: '',
    created_at: STAMP,
    updated_at: STAMP,
    deleted_at: null,
    server_updated_at: STAMP,
    ...overrides,
  };
}

/** Card ids sort in insertion order, so a page boundary is easy to assert. */
function cardId(index: number): string {
  return `22222222-2222-7222-8222-${String(index).padStart(12, '0')}`;
}

function cardRow(index: number, overrides: Partial<Row> = {}): Row {
  return {
    id: cardId(index),
    client_id: cardId(index),
    user_id: 'u-1',
    deck_id: '11111111-1111-7111-8111-111111111111',
    kind: 'basic',
    front: `front ${index}`,
    back: `back ${index}`,
    state: 'new',
    due_at: null,
    stability: null,
    difficulty: null,
    scheduled_days: 0,
    learning_steps: 0,
    reps: 0,
    lapses: 0,
    last_reviewed_at: null,
    created_at: STAMP,
    updated_at: STAMP,
    deleted_at: null,
    server_updated_at: STAMP,
    ...overrides,
  };
}

describe('getSyncSnapshot page (#2359)', () => {
  it('carries at most one page and resumes after the last row, ties included', async () => {
    // A Pro member at the plan cap, every row stamped by the same import
    // transaction: paging on the stamp alone would skip the rest of the tie.
    const rows = Array.from({ length: 10_000 }, (_, index) => cardRow(index));
    const { client, calls } = makeClient({
      flashcard_decks: { data: [deckRow()], error: null },
      flashcards: { data: rows, error: null },
    });
    const repo = createFlashcardsRepository(client);

    const first = await repo.getSyncSnapshot('u-1');
    expect(first.cards).toHaveLength(SYNC_PAGE_SIZE);
    expect(first.cards[0]?.id).toBe(cardId(0));
    expect(first.cards.at(-1)?.id).toBe(cardId(SYNC_PAGE_SIZE - 1));
    expect(first.hasMore).toBe(true);
    expect(first.cursor).not.toBeNull();

    const position = decodeSyncCursor(first.cursor).positions.flashcards;
    expect(position).toEqual({ stamp: STAMP, id: cardId(SYNC_PAGE_SIZE - 1) });

    const second = await repo.getSyncSnapshot('u-1', decodeSyncCursor(first.cursor));
    expect(second.cards).toHaveLength(SYNC_PAGE_SIZE);
    expect(second.cards[0]?.id).toBe(cardId(SYNC_PAGE_SIZE));
    expect(second.cards.at(-1)?.id).toBe(cardId(SYNC_PAGE_SIZE * 2 - 1));
    expect(second.cards.some((card) => first.cards.some((sent) => sent.id === card.id))).toBe(
      false
    );
    // The second page starts inside the tie, after the id the first page ended on.
    expect(calls).toContain(
      `flashcards:or server_updated_at.gt.${STAMP},and(server_updated_at.eq.${STAMP},id.gt.${cardId(
        SYNC_PAGE_SIZE - 1
      )})`
    );

    // Following the cursor converges on the whole deck, each row once.
    const seen = new Set(first.cards.map((card) => card.id));
    let page = second;
    for (const card of page.cards) seen.add(card.id);
    while (page.hasMore) {
      page = await repo.getSyncSnapshot('u-1', decodeSyncCursor(page.cursor));
      for (const card of page.cards) seen.add(card.id);
    }
    expect(seen.size).toBe(10_000);
  });

  it('answers a pre-paging ISO cursor with rows strictly after its stamp', async () => {
    const { client, calls } = makeClient({
      flashcard_decks: { data: [], error: null },
      flashcards: {
        data: [
          cardRow(0, { server_updated_at: '2026-12-01T07:00:00+00:00' }),
          cardRow(1, { server_updated_at: STAMP }),
        ],
        error: null,
      },
    });
    const repo = createFlashcardsRepository(client);

    const page = await repo.getSyncSnapshot('u-1', decodeSyncCursor('2026-12-01T07:30:00.000Z'));

    expect(page.cards.map((card) => card.id)).toEqual([cardId(1)]);
    expect(calls).toContain(`flashcards:or server_updated_at.gt.2026-12-01T07:30:00.000Z`);
    expect(page.hasMore).toBe(false);
    expect(decodeSyncCursor(page.cursor).positions.flashcards).toEqual({
      stamp: STAMP,
      id: cardId(1),
    });
  });

  it('keeps the position of a table whose page held no row', async () => {
    const { client } = makeClient({
      flashcard_decks: { data: [deckRow()], error: null },
      flashcards: { data: [], error: null },
    });
    const repo = createFlashcardsRepository(client);

    const first = await repo.getSyncSnapshot('u-1');
    const second = await repo.getSyncSnapshot('u-1', decodeSyncCursor(first.cursor));

    expect(second.cards).toEqual([]);
    expect(decodeSyncCursor(second.cursor).positions.flashcards).toEqual(
      decodeSyncCursor(first.cursor).positions.flashcards
    );
  });

  it('fails the page on a database error instead of answering an empty one', async () => {
    const { client } = makeClient({
      flashcard_decks: { data: [], error: null },
      flashcards: { data: [], error: { message: 'boom' } },
    });
    const repo = createFlashcardsRepository(client);

    await expect(repo.getSyncSnapshot('u-1')).rejects.toMatchObject({
      operation: 'getSyncSnapshot',
    });
  });
});
