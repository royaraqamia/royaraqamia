import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createSupabaseAgentMemoriesRepository } from '@/backend/repositories/agent/agent-memories-repository';

interface Result {
  data?: unknown;
  error?: unknown;
}

type RpcImpl = (name: string, args: Record<string, unknown>) => Result | Promise<Result>;

/**
 * A PostgREST-shaped fake: it records the chain a call builds and answers one
 * scripted result. The shape of the request is the contract here — a read that
 * forgets `deleted_at is null` is what would hand the page a forgotten fact.
 */
class Builder {
  constructor(
    private readonly table: string,
    private readonly calls: string[],
    private readonly next: () => Result
  ) {}

  private log(op: string): this {
    this.calls.push(`${this.table}:${op}`);
    return this;
  }

  select(columns?: string) {
    return this.log(`select ${String(columns)}`);
  }
  insert(row: unknown) {
    return this.log(`insert ${JSON.stringify(row)}`);
  }
  update(row: unknown) {
    return this.log(`update ${JSON.stringify(row)}`);
  }
  upsert(row: unknown, options?: { onConflict?: string }) {
    return this.log(`upsert ${JSON.stringify(row)} on ${String(options?.onConflict)}`);
  }
  delete() {
    return this.log('delete');
  }
  eq(column: string, value: unknown) {
    return this.log(`eq ${column}=${String(value)}`);
  }
  is(column: string, value: unknown) {
    return this.log(`is ${column}=${String(value)}`);
  }
  order(column: string, options?: { ascending?: boolean }) {
    return this.log(`order ${column} ${options?.ascending ? 'asc' : 'desc'}`);
  }
  single() {
    this.log('single');
    return Promise.resolve(this.next());
  }
  maybeSingle() {
    this.log('maybeSingle');
    return Promise.resolve(this.next());
  }
  then(resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) {
    return Promise.resolve(this.next()).then(resolve, reject);
  }
}

function makeClient(
  results: Record<string, Result | Result[]> = {},
  rpcResults: Record<string, Result | Result[]> = {},
  rpcImpl?: RpcImpl
) {
  const calls: string[] = [];
  const cursors: Record<string, number> = {};

  const scripted = (key: string, entry: Result | Result[] | undefined): Result => {
    if (Array.isArray(entry)) {
      const index = Math.min(cursors[key] ?? 0, entry.length - 1);
      cursors[key] = (cursors[key] ?? 0) + 1;
      return entry[index] ?? {};
    }
    return entry ?? {};
  };

  const from = (table: string) => new Builder(table, calls, () => scripted(table, results[table]));

  // Reads, the duplicate answer and the roll-off are functions, not table
  // lists: the fake records the arguments and answers what the script says.
  const rpc = (name: string, args: Record<string, unknown>) => {
    calls.push(`rpc ${name} ${JSON.stringify(args)}`);
    return Promise.resolve(
      rpcImpl ? rpcImpl(name, args) : scripted(`rpc:${name}`, rpcResults[name])
    );
  };

  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}

const row = {
  id: 'memory-1',
  user_id: 'member-1',
  scope: 'account',
  product: null,
  thread_id: null,
  kind: 'preference',
  text: 'أحبّ القهوة السادة',
  source_turn_id: null,
  confidence: 1,
  created_at: '2026-11-15T09:00:00.000Z',
  updated_at: '2026-11-15T09:00:00.000Z',
  deleted_at: null,
  fact_key: 'hash',
};

const write = {
  userId: 'member-1',
  text: 'أحبّ القهوة السادة',
  scope: 'account' as const,
  product: null,
  threadId: null,
  kind: 'preference' as const,
  sourceTurnId: null,
  confidence: 1,
};

describe('the fact repository', () => {
  it('answers one keyset page and a cursor from a store of 1,000 facts', async () => {
    const allRows = Array.from({ length: 1000 }, (_, index) => ({
      ...row,
      id: `memory-${1000 - index}`,
      created_at: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
    })).reverse();
    const { client, calls } = makeClient({}, {}, (name, args) => {
      expect(name).toBe('agent_memory_page');
      // The fake honours the keyset and the page size the RPC is asked for.
      const before = args.p_before as string | null;
      const live = before ? allRows.filter((candidate) => candidate.created_at < before) : allRows;
      return { data: live.slice(0, args.p_limit as number), error: null };
    });
    const repository = createSupabaseAgentMemoriesRepository(client);

    const page = await repository.list('member-1');

    expect(page.facts).toHaveLength(50);
    expect(page.nextCursor).not.toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('"p_limit":51');
    expect(calls[0]).toContain('"p_user_id":"member-1"');
    expect(calls.some((call) => call.includes('agent_memories:select'))).toBe(false);

    // The cursor is opaque to the page; the repository takes it apart for the
    // next request and the keyset moves strictly forward.
    const second = await repository.list('member-1', { before: page.nextCursor });
    expect(second.facts).toHaveLength(50);
    expect(second.facts[0]?.id).not.toBe(page.facts[0]?.id);
    expect(calls[1]).toContain('"p_before":');
  });

  it('walks every page for the export without ever asking for the whole store', async () => {
    const allRows = Array.from({ length: 500 }, (_, index) => ({
      ...row,
      id: `memory-${index}`,
      created_at: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
    })).reverse();
    const { client, calls } = makeClient({}, {}, (_name, args) => {
      const before = args.p_before as string | null;
      const live = before ? allRows.filter((candidate) => candidate.created_at < before) : allRows;
      return { data: live.slice(0, args.p_limit as number), error: null };
    });

    const facts = await createSupabaseAgentMemoriesRepository(client).all('member-1');

    expect(facts).toHaveLength(500);
    expect(calls.every((call) => call.includes('"p_limit":101'))).toBe(true);
  });

  it('writes the row as the caller, with the key its scope names', async () => {
    const { client, calls } = makeClient({
      agent_memories: { data: row, error: null },
    });
    const repository = createSupabaseAgentMemoriesRepository(client);

    const memory = await repository.insert(write);

    expect(memory.id).toBe('memory-1');
    expect(calls[0]).toContain('"user_id":"member-1"');
    expect(calls[0]).toContain('"scope":"account"');
    expect(calls[0]).toContain('"confidence":1');
  });

  it('answers a duplicate from one indexed lookup and never lists the store', async () => {
    const { client, calls } = makeClient(
      { agent_memories: { data: null, error: { code: '23505' } } },
      {
        agent_memory_find_duplicate: {
          data: { ...row, text: '  أحبّ القهوة السادة  ' },
          error: null,
        },
      }
    );
    const repository = createSupabaseAgentMemoriesRepository(client);

    const memory = await repository.insert(write);

    expect(memory.id).toBe('memory-1');
    expect(calls.filter((call) => call.startsWith('rpc agent_memory_find_duplicate'))).toHaveLength(
      1
    );
    expect(calls.find((call) => call.startsWith('rpc agent_memory_find_duplicate'))).toContain(
      '"p_user_id":"member-1"'
    );
    expect(calls.some((call) => call.startsWith('rpc agent_memory_page'))).toBe(false);
  });

  it('rolls off at the cap and offers the fact once more', async () => {
    const { client, calls } = makeClient(
      {
        agent_memories: [
          { data: null, error: { code: 'PL001', message: 'the plan cap for memories is reached' } },
          { data: row, error: null },
        ],
      },
      { agent_memory_make_room: { data: 1, error: null } }
    );

    const memory = await createSupabaseAgentMemoriesRepository(client).insert(write);

    expect(memory.id).toBe('memory-1');
    expect(calls.some((call) => call.startsWith('rpc agent_memory_make_room'))).toBe(true);
    expect(calls.filter((call) => call.includes('agent_memories:insert'))).toHaveLength(2);
  });

  it('edits only a live row of the caller', async () => {
    const { client, calls } = makeClient({
      agent_memories: { data: { ...row, text: 'أحبّ القهوة بالحليب' }, error: null },
    });
    const repository = createSupabaseAgentMemoriesRepository(client);

    const updated = await repository.update('member-1', 'memory-1', {
      text: 'أحبّ القهوة بالحليب',
    });

    expect(updated?.text).toBe('أحبّ القهوة بالحليب');
    expect(calls.slice(1)).toEqual([
      'agent_memories:eq id=memory-1',
      'agent_memories:eq user_id=member-1',
      'agent_memories:is deleted_at=null',
      'agent_memories:select *',
      'agent_memories:maybeSingle',
    ]);
  });

  it('forgets through the one function, and says when there was nothing live', async () => {
    const { client, calls } = makeClient(
      {},
      {
        agent_memory_forget: [
          { data: true, error: null },
          { data: false, error: null },
        ],
      }
    );
    const repository = createSupabaseAgentMemoriesRepository(client);

    expect(await repository.forget('memory-1')).toBe(true);
    expect(await repository.forget('memory-2')).toBe(false);
    // The member is not an argument: the function reads `auth.uid()` from the
    // caller's own session, so an id cannot be paired with somebody else.
    expect(calls).toEqual([
      'rpc agent_memory_forget {"p_memory_id":"memory-1"}',
      'rpc agent_memory_forget {"p_memory_id":"memory-2"}',
    ]);
  });

  it('forgets a conversation as one function too, and answers how many went', async () => {
    const { client, calls } = makeClient(
      {},
      { agent_memory_forget_thread: { data: 3, error: null } }
    );
    const repository = createSupabaseAgentMemoriesRepository(client);

    expect(await repository.forgetThread('thread-1')).toBe(3);
    expect(calls).toEqual(['rpc agent_memory_forget_thread {"p_thread_id":"thread-1"}']);
  });

  it('reads the switches, and answers every scope on when there is no row', async () => {
    const { client } = makeClient({ agent_memory_settings: { data: null, error: null } });
    const repository = createSupabaseAgentMemoriesRepository(client);

    expect(await repository.settings('member-1')).toEqual({
      account: true,
      product: true,
      thread: true,
    });
  });

  it('writes only the switch it was given, and answers all three', async () => {
    const { client, calls } = makeClient({
      agent_memory_settings: [
        { data: null, error: null },
        {
          data: {
            user_id: 'member-1',
            account_enabled: true,
            product_enabled: true,
            thread_enabled: false,
          },
          error: null,
        },
      ],
    });
    const repository = createSupabaseAgentMemoriesRepository(client);

    expect(await repository.saveSettings('member-1', { thread: false })).toEqual({
      account: true,
      product: true,
      thread: false,
    });
    expect(calls).toContain('agent_memory_settings:eq user_id=member-1');
    expect(calls.some((call) => call.includes('"thread_enabled":false'))).toBe(true);
  });
});
