import { describe, expect, it, vi } from 'vitest';

import { createSupabaseTurnWake } from '@/backend/services/chat/turn-wake';

function fakeSupabase() {
  let status: ((value: string) => void) | null = null;
  let onInsert: (() => void) | null = null;
  const channel = {
    on: vi.fn((_event: string, _filter: unknown, callback: () => void) => {
      onInsert = callback;
      return channel;
    }),
    subscribe: vi.fn((callback: (value: string) => void) => {
      status = callback;
      return channel;
    }),
  };
  const supabase = {
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(async () => 'ok' as const),
  };
  return {
    supabase,
    channel,
    connect: () => status?.('SUBSCRIBED'),
    disconnect: () => status?.('CHANNEL_ERROR'),
    insert: () => onInsert?.(),
  };
}

describe('the Realtime turn wake (ADR-0286)', () => {
  it('subscribes to agent_turns INSERTs and reports connected only after SUBSCRIBED', () => {
    const fake = fakeSupabase();
    const wake = createSupabaseTurnWake(fake.supabase as never);

    expect(fake.channel.on).toHaveBeenCalledWith(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'agent_turns' },
      expect.any(Function)
    );
    expect(wake.connected()).toBe(false);

    fake.connect();
    expect(wake.connected()).toBe(true);

    wake.close();
    expect(fake.supabase.removeChannel).toHaveBeenCalledWith(fake.channel);
    expect(wake.connected()).toBe(false);
  });

  it('latches the subscribe catch-up wake and resolves a waiting call on the next insert', async () => {
    const fake = fakeSupabase();
    const wake = createSupabaseTurnWake(fake.supabase as never);

    fake.connect();
    await wake.wait(60_000);

    let resolved = false;
    const pending = wake.wait(60_000).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    fake.insert();
    await pending;
    expect(resolved).toBe(true);
    wake.close();
  });

  it('drops connected on an error and resolves a pending wait when closed', async () => {
    const fake = fakeSupabase();
    const wake = createSupabaseTurnWake(fake.supabase as never);

    fake.connect();
    await wake.wait(60_000);
    fake.disconnect();
    expect(wake.connected()).toBe(false);
    await wake.wait(60_000);

    const pending = wake.wait(60_000);
    wake.close();
    await expect(pending).resolves.toBeUndefined();
  });
});
