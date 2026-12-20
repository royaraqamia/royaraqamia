import { describe, expect, it, vi } from 'vitest';

import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';
import type { AgentTurnEventRecord } from '@/backend/repositories/chat/agent-turn-events-repository';
import {
  TURN_EVENT_DISCONNECTED_POLL_MS,
  TURN_EVENT_TAIL_LIMIT,
  TURN_EVENT_WAKE_FALLBACK_MS,
  TURN_STREAM_DEADLINE_MS,
  tailTurnEvents,
  type TurnTailDeps,
} from '@/backend/services/chat/turn-event-tail';
import type { TurnWake } from '@/backend/services/chat/turn-wake';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const MESSAGE = { id: 'message-1', senderKind: 'agent', body: 'الجواب' } as never;

function event(seq: number, payload: unknown): AgentTurnEventRecord {
  return {
    seq,
    turnId: 'turn-1',
    kind: (payload as { type: string }).type as never,
    event: payload as never,
    createdAt: '2026-12-20T00:00:00.000Z',
  };
}

function controllableWake(connected = true) {
  let linked = connected;
  let pending: (() => void) | null = null;
  const waits: number[] = [];
  const wake: TurnWake = {
    wait: vi.fn((timeoutMs: number) => {
      waits.push(timeoutMs);
      return new Promise<void>((resolve) => {
        pending = resolve;
      });
    }),
    connected: () => linked,
    close: () => {
      const resolve = pending;
      pending = null;
      resolve?.();
    },
  };
  return {
    wake,
    waits,
    fire: () => {
      const resolve = pending;
      pending = null;
      resolve?.();
    },
    setConnected: (value: boolean) => {
      linked = value;
    },
  };
}

function deps(
  readTail: TurnTailDeps['events']['readTail'],
  wake: TurnWake,
  overrides: Partial<TurnTailDeps> = {}
): TurnTailDeps {
  return {
    turnId: 'turn-1',
    cursor: 0,
    events: { readTail },
    wake,
    latestAnswer: vi.fn(async () => MESSAGE),
    ...overrides,
  };
}

async function collect(generator: AsyncGenerator<{ seq?: number; event: unknown }>) {
  const frames: { seq?: number; event: unknown }[] = [];
  for await (const frame of generator) frames.push(frame);
  return frames;
}

describe('the push-driven turn event tail (ADR-0292)', () => {
  it('waits on the Realtime wake with the long fallback instead of polling every 800 ms', async () => {
    const reads = vi.fn(async () => ({ events: [], turnState: 'running' }));
    const fake = controllableWake(true);
    const abort = new AbortController();
    const pending = tailTurnEvents(deps(reads, fake.wake, { signal: abort.signal })).next();

    await flush();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads).toHaveBeenCalledWith('turn-1', 0, TURN_EVENT_TAIL_LIMIT);
    expect(fake.waits).toEqual([TURN_EVENT_WAKE_FALLBACK_MS]);
    expect(fake.waits[0]).toBeGreaterThan(800);

    abort.abort();
    fake.wake.close();
    await expect(pending).resolves.toMatchObject({ done: true });
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('delivers a runner terminal event as soon as the wake fires, without waiting for a poll tick', async () => {
    const done = event(5, { type: 'done', message: MESSAGE });
    const reads = vi
      .fn()
      .mockResolvedValueOnce({ events: [], turnState: 'running' })
      .mockResolvedValueOnce({ events: [done], turnState: 'settled' });
    const fake = controllableWake(true);
    const generator = tailTurnEvents(deps(reads, fake.wake));

    const pending = generator.next();
    await flush();
    expect(fake.wake.wait).toHaveBeenCalledTimes(1);

    fake.fire();
    await expect(pending).resolves.toEqual({ value: { seq: 5, event: done.event }, done: false });
    await expect(generator.next()).resolves.toMatchObject({ done: true });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(fake.wake.wait).toHaveBeenCalledTimes(1);
  });

  it('replays from the reconnect cursor in order and closes on the buffered terminal', async () => {
    const delta = event(8, { type: 'delta', text: 'جواب' });
    const done = event(9, { type: 'done', message: MESSAGE });
    const reads = vi.fn(async () => ({ events: [delta, done], turnState: 'settled' }));
    const fake = controllableWake(true);
    const latestAnswer = vi.fn(async () => MESSAGE);

    const frames = await collect(
      tailTurnEvents(deps(reads, fake.wake, { cursor: 7, latestAnswer }))
    );

    expect(reads).toHaveBeenCalledWith('turn-1', 7, TURN_EVENT_TAIL_LIMIT);
    expect(frames).toEqual([
      { seq: 8, event: delta.event },
      { seq: 9, event: done.event },
    ]);
    expect(fake.wake.wait).not.toHaveBeenCalled();
    expect(latestAnswer).not.toHaveBeenCalled();
  });

  it('closes a settled turn with no buffered terminal by reading the stored answer once', async () => {
    const reads = vi.fn(async () => ({ events: [], turnState: 'settled' }));
    const fake = controllableWake(true);
    const latestAnswer = vi.fn(async () => MESSAGE);

    const frames = await collect(tailTurnEvents(deps(reads, fake.wake, { latestAnswer })));

    expect(frames).toEqual([{ seq: undefined, event: { type: 'done', message: MESSAGE } }]);
    expect(latestAnswer).toHaveBeenCalledTimes(1);
    expect(fake.wake.wait).not.toHaveBeenCalled();
  });

  it('falls back to the wider connected poll only while the socket is disconnected', async () => {
    const reads = vi
      .fn()
      .mockResolvedValueOnce({ events: [], turnState: 'running' })
      .mockResolvedValueOnce({ events: [], turnState: 'failed' });
    const fake = controllableWake(false);
    const latestAnswer = vi.fn(async () => MESSAGE);
    const generator = tailTurnEvents(deps(reads, fake.wake, { latestAnswer }));

    const pending = generator.next();
    await flush();
    expect(fake.waits).toEqual([TURN_EVENT_DISCONNECTED_POLL_MS]);
    expect(fake.waits[0]).toBeGreaterThan(800);

    fake.fire();
    const frame = await pending;
    expect(frame.value).toEqual({
      seq: undefined,
      event: { type: 'error', error: FAILURE_SENTENCES.provider },
    });
    await expect(generator.next()).resolves.toMatchObject({ done: true });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(latestAnswer).not.toHaveBeenCalled();
  });

  it('closes a stuck turn at the 600 s ceiling even when no event ever arrives', async () => {
    expect(TURN_STREAM_DEADLINE_MS).toBe(10 * 60_000);
    let clock = 0;
    const waits: number[] = [];
    const wake: TurnWake = {
      wait: vi.fn(async (timeoutMs: number) => {
        waits.push(timeoutMs);
        clock += timeoutMs;
      }),
      connected: () => false,
      close: () => undefined,
    };
    const reads = vi.fn(async () => ({ events: [], turnState: 'running' }));

    const frames = await collect(
      tailTurnEvents(
        deps(reads, wake, {
          now: () => clock,
          deadlineMs: 1_000,
          disconnectedPollMs: 400,
        })
      )
    );

    expect(frames).toEqual([]);
    expect(waits).toEqual([400, 400, 200]);
    expect(reads).toHaveBeenCalledTimes(3);
  });
});
