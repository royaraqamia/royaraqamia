import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';

/**
 * The long-lived turn worker's wake source (ADR-0286).
 *
 * `wait` resolves when a queued turn may exist, or after the caller's fallback
 * delay. A wake received before `wait` is latched, so an INSERT that lands
 * between the claim and the sleep is not missed.
 */
export interface TurnWake {
  wait(timeoutMs: number): Promise<void>;
  connected(): boolean;
  close(): void;
}

/** The latched Realtime wake both the worker and the member stream ride. */
function createLatchedWake(
  supabase: SupabaseClient<Database>,
  channelName: string,
  bind: (channel: RealtimeChannel, notify: () => void) => RealtimeChannel
): TurnWake {
  let pending = false;
  let waiter: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let linked = false;
  let closed = false;

  const signal = () => {
    if (closed) return;
    if (waiter) {
      const resolve = waiter;
      waiter = null;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve();
      return;
    }
    pending = true;
  };

  const channel = bind(supabase.channel(channelName), signal).subscribe((status) => {
    if (closed) return;
    if (status === 'SUBSCRIBED') {
      linked = true;
      signal();
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      linked = false;
      signal();
    }
  });

  return {
    wait(timeoutMs: number): Promise<void> {
      if (closed) return Promise.resolve();
      if (pending) {
        pending = false;
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        waiter = resolve;
        timer = setTimeout(() => {
          waiter = null;
          timer = null;
          resolve();
        }, timeoutMs);
      });
    },
    connected: () => linked && !closed,
    close(): void {
      if (closed) return;
      closed = true;
      linked = false;
      pending = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const resolve = waiter;
      waiter = null;
      resolve?.();
      void supabase.removeChannel(channel).catch(() => undefined);
    },
  };
}

/**
 * Subscribes to Realtime INSERTs on `public.agent_turns` as the service role
 * and turns each into a one-shot wake. `SUBSCRIBED` also wakes the worker: an
 * event that arrived while the socket was reconnecting is caught by the next
 * claim, and a disconnected socket falls back to the short poll in the runner.
 */
export function createSupabaseTurnWake(
  supabase: SupabaseClient<Database>,
  channelName = 'agent-turn-wake'
): TurnWake {
  return createLatchedWake(supabase, channelName, (channel, notify) =>
    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'agent_turns' },
      () => notify()
    )
  );
}

let eventWakeSequence = 0;

/**
 * The member stream's wake source (ADR-0292).
 *
 * Subscribes to Realtime INSERTs on `public.agent_turn_events` for one turn
 * (and UPDATEs on its `agent_turns` row, so a terminal state written without a
 * buffered terminal still wakes the reader). It is the same latched shape as
 * the worker's wake: `SUBSCRIBED` catches up anything missed before the socket
 * was linked, and a disconnected socket lets the stream fall back to its poll.
 */
export function createSupabaseTurnEventWake(
  supabase: SupabaseClient<Database>,
  turnId: string,
  channelName = `agent-turn-events-${turnId}-${++eventWakeSequence}`
): TurnWake {
  return createLatchedWake(supabase, channelName, (channel, notify) =>
    channel
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'agent_turn_events',
          filter: `turn_id=eq.${turnId}`,
        },
        () => notify()
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'agent_turns',
          filter: `id=eq.${turnId}`,
        },
        () => notify()
      )
  );
}
