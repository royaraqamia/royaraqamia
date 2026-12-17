import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createSupabaseChatAgentRepository } from '@/backend/repositories/chat/chat-agent-repository';

class InsertBuilder {
  constructor(
    private readonly calls: string[],
    private readonly result: { data: unknown; error: unknown }
  ) {}

  insert(row: unknown) {
    this.calls.push(`insert ${JSON.stringify(row)}`);
    return this;
  }
  select(columns: string) {
    this.calls.push(`select ${columns}`);
    return this;
  }
  single() {
    this.calls.push('single');
    return Promise.resolve(this.result);
  }
}

function makeClient(options: {
  insertResult?: { data: unknown; error: unknown };
  rpcResult?: { data: unknown; error: unknown };
}) {
  const calls: string[] = [];
  const rpc = vi.fn(async (name: string, args: unknown) => {
    calls.push(`rpc ${name} ${JSON.stringify(args)}`);
    return options.rpcResult ?? { data: true, error: null };
  });
  const from = vi.fn(() => {
    calls.push('from agent_turns');
    return new InsertBuilder(
      calls,
      options.insertResult ?? { data: { id: 'turn-1' }, error: null }
    );
  });
  return { client: { from, rpc } as unknown as SupabaseClient, calls, rpc };
}

describe('the assistant turn repository', () => {
  it('stores the reserved usage event on the turn row', async () => {
    const { client, calls } = makeClient({});

    const id = await createSupabaseChatAgentRepository(client).startTurn(
      'conversation-1',
      'user-1',
      'سؤالي',
      { clientId: 'client-1', usageEventId: 'event-1' }
    );

    expect(id).toBe('turn-1');
    expect(
      calls.some((call) => call.startsWith('insert') && call.includes('"usage_event_id":"event-1"'))
    ).toBe(true);
  });

  it('omits the usage event for a turn that never reserved one', async () => {
    const { client, calls } = makeClient({});

    await createSupabaseChatAgentRepository(client).startTurn('conversation-1', 'user-1', 'سؤال');

    expect(calls.some((call) => call.includes('usage_event_id'))).toBe(false);
  });

  it('writes the transcript through the service-role-only function', async () => {
    const { client, rpc } = makeClient({ rpcResult: { data: true, error: null } });
    const repository = createSupabaseChatAgentRepository(client);

    const saved = await repository.setMessageTranscript('message-1', 'user-1', 'اشتريت قهوة');

    expect(saved).toBe(true);
    expect(rpc).toHaveBeenCalledWith('set_chat_message_transcript', {
      p_message_id: 'message-1',
      p_user_id: 'user-1',
      p_body: 'اشتريت قهوة',
    });
  });
});
