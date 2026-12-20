import { describe, expect, it, vi } from 'vitest';

import {
  createSupabaseTurnEventWake,
  createSupabaseTurnWake,
} from '@/backend/services/chat/turn-wake';

function fakeSupabase() {
  let status: ((value: string) => void) | null = null;
  const inserts: (() => void)[] = [];
  const channel = {
    on: vi.fn((_event: string, _filter: unknown, callback: () => void) => {
      inserts.push(callback);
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
    insert: () => inserts[0]?.(),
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

describe('the Realtime turn-event wake (ADR-0292)', () => {
  it("subscribes to one turn's event INSERTs and its state UPDATEs", () => {
    const fake = fakeSupabase();
    const wake = createSupabaseTurnEventWake(fake.supabase as never, 'turn-1');

    expect(fake.supabase.channel).toHaveBeenCalledWith(
      expect.stringMatching(/^agent-turn-events-turn-1-\d+$/)
    );
    expect(fake.channel.on).toHaveBeenNthCalledWith(
      1,
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'agent_turn_events',
        filter: 'turn_id=eq.turn-1',
      },
      expect.any(Function)
    );
    expect(fake.channel.on).toHaveBeenNthCalledWith(
      2,
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'agent_turns',
        filter: 'id=eq.turn-1',
      },
      expect.any(Function)
    );
    wake.close();
  });

  it('wakes a waiting reader on an appended event and catches up on subscribe', async () => {
    const fake = fakeSupabase();
    const wake = createSupabaseTurnEventWake(fake.supabase as never, 'turn-2');

    let resolved = false;
    const pending = wake.wait(60_000).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    fake.insert();
    await pending;
    expect(resolved).toBe(true);

    // SUBSCRIBED is itself a wake: an event that landed before the socket
    // linked is caught by the next read.
    let caughtUp = false;
    const afterSubscribe = wake.wait(60_000).then(() => {
      caughtUp = true;
    });
    await Promise.resolve();
    expect(caughtUp).toBe(false);
    fake.connect();
    await afterSubscribe;
    expect(caughtUp).toBe(true);
    expect(wake.connected()).toBe(true);

    wake.close();
    expect(fake.supabase.removeChannel).toHaveBeenCalledWith(fake.channel);
  });
});
