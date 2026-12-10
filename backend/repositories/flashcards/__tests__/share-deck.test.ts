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
  row?: unknown;
}

/**
 * PostgREST-shaped fake for the share path: the chain methods used here
 * (`select`, `eq`, `is`, `update`, `maybeSingle`) all resolve to one answer, and
 * every terminal call records what the repository asked for.
 */
class Builder {
  private row: unknown;

  constructor(
    private readonly table: string,
    private readonly state: { calls: Call[]; columns?: string },
    private readonly answer: () => Result
  ) {}

  select(columns = '') {
    this.state.columns = columns;
    return this;
  }
  eq() {
    return this;
  }
  is() {
    return this;
  }
  update(row: unknown) {
    this.row = row;
    return this;
  }
  private record(): Call {
    const call: Call = { table: this.table, columns: this.state.columns, row: this.row };
    this.state.calls.push(call);
    return call;
  }
  maybeSingle() {
    this.record();
    return Promise.resolve(this.answer());
  }
  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    this.record();
    return Promise.resolve(this.answer()).then(onfulfilled, onrejected);
  }
}

function makeClient(options: {
  from?: () => Result;
  rpc?: (name: string, args: Record<string, unknown>) => Result;
}) {
  const state = { calls: [] as Call[], columns: undefined as string | undefined };
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const from = (table: string) =>
    new Builder(table, state, () => options.from?.() ?? { data: null, error: null });
  const rpc = (name: string, args: Record<string, unknown>) => {
    rpcCalls.push({ name, args });
    return Promise.resolve(options.rpc?.(name, args) ?? { data: null, error: null });
  };
  return {
    client: { from: vi.fn(from), rpc: vi.fn(rpc) } as unknown as SupabaseClient<Database>,
    state,
    rpcCalls,
  };
}

const USER_ID = '11111111-1111-7111-8111-111111111111';
const DECK_ID = '22222222-2222-7222-8222-222222222222';
const TOKEN = 'a'.repeat(32);

describe('flashcards shares', () => {
  it('mints a 32-character token and snapshots the deck through the function', async () => {
    const { client, rpcCalls } = makeClient({
      rpc: () => ({ data: { token: TOKEN, createdAt: '2026-12-10T00:00:00+00:00' }, error: null }),
    });
    const share = await createFlashcardsRepository(client).saveDeckShare(USER_ID, DECK_ID);

    expect(share).toEqual({ token: TOKEN, createdAt: '2026-12-10T00:00:00.000Z' });
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.name).toBe('save_deck_share');
    expect(rpcCalls[0]?.args.p_user_id).toBe(USER_ID);
    expect(rpcCalls[0]?.args.p_deck_id).toBe(DECK_ID);
    expect(String(rpcCalls[0]?.args.p_token)).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('answers null when the deck is not the caller’s', async () => {
    const { client } = makeClient({ rpc: () => ({ data: null, error: null }) });
    await expect(
      createFlashcardsRepository(client).saveDeckShare(USER_ID, DECK_ID)
    ).resolves.toBeNull();
  });

  it('reads the owner’s live link and hides a revoked one', async () => {
    const live = makeClient({
      from: () => ({
        data: { token: TOKEN, created_at: '2026-12-10T00:00:00+00:00' },
        error: null,
      }),
    });
    await expect(
      createFlashcardsRepository(live.client).getDeckShare(USER_ID, DECK_ID)
    ).resolves.toEqual({ token: TOKEN, createdAt: '2026-12-10T00:00:00.000Z' });

    const none = makeClient({ from: () => ({ data: null, error: null }) });
    await expect(
      createFlashcardsRepository(none.client).getDeckShare(USER_ID, DECK_ID)
    ).resolves.toBeNull();
  });

  it('revokes by wiping the snapshot, not merely hiding it', async () => {
    const { client, state } = makeClient({ from: () => ({ data: [{ id: 'x' }], error: null }) });
    await expect(createFlashcardsRepository(client).revokeDeckShare(USER_ID, TOKEN)).resolves.toBe(
      true
    );
    expect(state.calls[0]?.row).toMatchObject({
      title: '',
      description: '',
      cards: [],
      card_count: 0,
    });
    expect(state.calls[0]?.row).toHaveProperty('revoked_at');
  });

  it('answers false when there was no live link to revoke', async () => {
    const { client } = makeClient({ from: () => ({ data: [], error: null }) });
    await expect(createFlashcardsRepository(client).revokeDeckShare(USER_ID, TOKEN)).resolves.toBe(
      false
    );
  });

  it('returns the preview projection and refuses a malformed body', async () => {
    const preview = {
      title: 'مجموعة',
      description: '',
      cardCount: 1,
      cards: [{ kind: 'basic', front: 'سؤال', back: 'جواب' }],
      createdAt: '2026-12-10T00:00:00+00:00',
    };
    const { client } = makeClient({ rpc: () => ({ data: preview, error: null }) });
    await expect(
      createFlashcardsRepository(client).getDeckSharePreview(TOKEN)
    ).resolves.toMatchObject({ title: 'مجموعة', cardCount: 1 });

    const broken = makeClient({ rpc: () => ({ data: { title: 1 }, error: null }) });
    await expect(
      createFlashcardsRepository(broken.client).getDeckSharePreview(TOKEN)
    ).rejects.toThrow(/getDeckSharePreview/);
  });

  it('copies a link in one call and reads a revoked token as null', async () => {
    const copied = makeClient({
      rpc: () => ({ data: { deckId: DECK_ID, title: 'مجموعة', cards: 3 }, error: null }),
    });
    await expect(
      createFlashcardsRepository(copied.client).copyDeckShare(USER_ID, TOKEN)
    ).resolves.toEqual({ deckId: DECK_ID, title: 'مجموعة', cards: 3 });

    const revoked = makeClient({ rpc: () => ({ data: null, error: null }) });
    await expect(
      createFlashcardsRepository(revoked.client).copyDeckShare(USER_ID, TOKEN)
    ).resolves.toBeNull();
  });
});
