import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentTurnRow } from '@/backend/repositories/chat/chat-agent-repository';
import {
  ChatTurnRunnerService,
  TURN_POLL_MAX_MS,
  TURN_WAKE_FALLBACK_MS,
} from '@/backend/services/chat/chat-turn-runner-service';

const TURN: AgentTurnRow = {
  id: 'turn-1',
  conversationId: 'conversation-1',
  memberId: 'user-1',
  question: 'سؤال',
  resumes: 0,
  state: 'queued',
  attachments: [],
  screen: null,
};

const SECOND: AgentTurnRow = {
  ...TURN,
  id: 'turn-2',
  conversationId: 'conversation-2',
  memberId: 'user-2',
};

const DONE = { type: 'done', message: { id: 'message-1' } } as never;

function make(
  overrides: {
    turn?: AgentTurnRow | null;
    session?: unknown;
    events?: unknown[];
    fail?: boolean;
    claim?: (excluded: string[]) => AgentTurnRow | null;
    sleep?: () => Promise<void>;
  } = {}
) {
  const events = {
    append: vi.fn(async () => 1),
    readAfter: vi.fn(async () => []),
    latestSeq: vi.fn(async () => 0),
    readTail: vi.fn(async () => ({ events: [], turnState: null })),
  };
  const turns = {
    claimQueuedTurn: vi.fn(async (excluded: string[] = []) =>
      overrides.claim
        ? overrides.claim(excluded)
        : overrides.turn === undefined
          ? TURN
          : overrides.turn
    ),
    failTurn: vi.fn(async () => undefined),
    settleTurn: vi.fn(async () => undefined),
    queueStats: vi.fn(async () => ({ queued: 3, running: 2, oldestWaitMs: 900, oldestRunMs: 400 })),
  };
  const session = {
    supabase: {} as never,
    release: vi.fn(async () => undefined),
  };
  const executeTurn = vi.fn(async function* (_turn: unknown) {
    if (overrides.fail) throw new Error('provider down');
    yield { type: 'delta', text: 'مرحبا' };
    yield { type: 'delta', text: ' بالعالم' };
    yield DONE;
  });
  const runner = new ChatTurnRunnerService({
    turns,
    events,
    openSession: async () =>
      overrides.session === undefined ? session : (overrides.session as never),
    service: () => ({ executeTurn }) as never,
    queue: { poolSize: 16, queueMax: 128, alertPct: 80, metricsMs: 60000 },
    sleep: overrides.sleep ? async () => overrides.sleep?.() : async () => undefined,
  });
  return { runner, events, turns, session, executeTurn };
}

afterEach(() => {
  delete process.env.TURN_POOL_SIZE;
  delete process.env.TURN_QUEUE_MAX;
  delete process.env.TURN_ALERT_PCT;
  delete process.env.TURN_METRICS_MS;
});

describe('the durable turn runner (ADR-0233)', () => {
  it('claims one turn, coalesces deltas into a row, and keeps the terminal event', async () => {
    const { runner, events, session, executeTurn } = make();

    const outcome = await runner.runOnce();

    expect(outcome).toBe('ran');
    expect(executeTurn).toHaveBeenCalledTimes(1);
    expect(executeTurn.mock.calls[0]?.[0]).toBe(TURN);
    // The claim's phase frame, one coalesced delta row and the ending.
    expect(events.append).toHaveBeenCalledTimes(3);
    expect(events.append).toHaveBeenNthCalledWith(1, TURN.id, { type: 'phase', phase: 'running' });
    expect(events.append).toHaveBeenNthCalledWith(2, TURN.id, {
      type: 'delta',
      text: 'مرحبا بالعالم',
    });
    expect(events.append).toHaveBeenNthCalledWith(3, TURN.id, DONE);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it('does not claim when the queue is empty', async () => {
    const { runner, events, turns } = make({ turn: null });

    expect(await runner.runOnce()).toBe('idle');
    expect(turns.claimQueuedTurn).toHaveBeenCalledTimes(1);
    expect(events.append).not.toHaveBeenCalled();
  });

  it('fails the turn and writes a terminal sentence when no session can be minted', async () => {
    const { runner, events, turns, executeTurn } = make({ session: null });

    expect(await runner.runOnce()).toBe('skipped');
    expect(executeTurn).not.toHaveBeenCalled();
    expect(events.append).toHaveBeenCalledWith(TURN.id, {
      type: 'error',
      error: 'جلسة العضو غير متاحة.',
    });
    expect(turns.failTurn).toHaveBeenCalledTimes(1);
  });

  it('writes a terminal error and releases the session when the model throws', async () => {
    const { runner, events, turns, session } = make({ fail: true });

    expect(await runner.runOnce()).toBe('failed');
    expect(turns.failTurn).toHaveBeenCalledTimes(1);
    expect(events.append).toHaveBeenCalledWith(TURN.id, {
      type: 'error',
      error: 'provider down',
    });
    expect(session.release).toHaveBeenCalledTimes(1);
  });
});

describe('the fair bounded pool (#2007)', () => {
  it('passes the in-flight members to the claim so the next turn comes from another member', async () => {
    const { runner, turns } = make({ turn: null });

    await runner.runOnce(['user-2']);

    expect(turns.claimQueuedTurn).toHaveBeenCalledWith(['user-2']);
  });

  it('fills the pool with one turn per member and round-robins the next claim', async () => {
    process.env.TURN_POOL_SIZE = '2';
    const claims: string[][] = [];
    const events = { append: vi.fn(async () => 1) };
    const executeTurn = vi.fn(async function* (_turn: unknown) {
      yield DONE;
    });
    const turns = {
      claimQueuedTurn: vi.fn(async (excluded: string[] = []) => {
        claims.push(excluded);
        if (claims.length === 1) return TURN;
        if (claims.length === 2) return SECOND;
        return null;
      }),
      failTurn: vi.fn(async () => undefined),
      settleTurn: vi.fn(async () => undefined),
      queueStats: vi.fn(async () => ({ queued: 0, running: 0, oldestWaitMs: 0, oldestRunMs: 0 })),
    };
    const runner = new ChatTurnRunnerService({
      turns,
      events: events as never,
      openSession: async () => ({ supabase: {} as never, release: vi.fn(async () => undefined) }),
      service: () => ({ executeTurn }) as never,
      queue: { poolSize: 2, queueMax: 64, alertPct: 80, metricsMs: 60000 },
      sleep: async () => runner.stop(),
    });

    await runner.run();

    expect(claims[0]).toEqual([]);
    expect(claims[1]).toEqual(['user-1']);
    expect(executeTurn).toHaveBeenCalledTimes(2);
    expect(events.append).toHaveBeenCalledWith(TURN.id, { type: 'phase', phase: 'running' });
    expect(events.append).toHaveBeenCalledWith(SECOND.id, { type: 'phase', phase: 'running' });
  });

  it('backs the idle poll off to the cap and resets it when a turn arrives', async () => {
    const delays: number[] = [];
    let claims = 0;
    const turns = {
      claimQueuedTurn: vi.fn(async () => {
        claims += 1;
        return claims === 6 ? TURN : null;
      }),
      failTurn: vi.fn(async () => undefined),
      settleTurn: vi.fn(async () => undefined),
      queueStats: vi.fn(async () => ({ queued: 0, running: 0, oldestWaitMs: 0, oldestRunMs: 0 })),
    };
    const runner = new ChatTurnRunnerService({
      turns,
      events: { append: vi.fn(async () => 1) } as never,
      openSession: async () => ({ supabase: {} as never, release: vi.fn(async () => undefined) }),
      service: () => ({
        executeTurn: async function* () {
          yield DONE;
        },
      }),
      queue: { poolSize: 1, queueMax: 64, alertPct: 80, metricsMs: 60000 },
      sleep: async (ms) => {
        delays.push(ms);
        if (delays.length >= 7) runner.stop();
      },
    });

    await runner.run();

    // 1s, 2s, 4s, 8s, cap at 15s, then the claimed turn resets the delay.
    expect(delays).toEqual([1000, 2000, 4000, 8000, 15000, 1000, 2000]);
  });
});

describe('the Realtime wake (ADR-0286)', () => {
  it('waits on the wake signal instead of sleeping the idle poll', async () => {
    const waits: number[] = [];
    const sleep = vi.fn(async () => undefined);
    let claims = 0;
    const holder: { runner?: ChatTurnRunnerService } = {};
    const wake = {
      wait: vi.fn(async (ms: number) => {
        waits.push(ms);
        if (waits.length === 2) holder.runner?.stop();
      }),
      connected: () => true,
      close: vi.fn(),
    };
    const turns = {
      claimQueuedTurn: vi.fn(async () => {
        claims += 1;
        return claims === 2 ? TURN : null;
      }),
      failTurn: vi.fn(async () => undefined),
      settleTurn: vi.fn(async () => undefined),
      queueStats: vi.fn(async () => ({ queued: 0, running: 0, oldestWaitMs: 0, oldestRunMs: 0 })),
    };
    const events = { append: vi.fn(async () => 1) };
    const runner = new ChatTurnRunnerService({
      turns,
      events: events as never,
      openSession: async () => ({ supabase: {} as never, release: vi.fn(async () => undefined) }),
      service: () => ({
        executeTurn: async function* () {
          yield DONE;
        },
      }),
      queue: { poolSize: 1, queueMax: 64, alertPct: 80, metricsMs: 60000 },
      wake,
      sleep,
    });
    holder.runner = runner;

    await runner.run();

    expect(waits).toEqual([TURN_WAKE_FALLBACK_MS, TURN_WAKE_FALLBACK_MS]);
    expect(sleep).not.toHaveBeenCalled();
    expect(executeTurnCount(events)).toBeGreaterThan(0);
    expect(wake.close).toHaveBeenCalled();
  });

  it('uses the short poll fallback while the wake socket is disconnected', async () => {
    const waits: number[] = [];
    const holder: { runner?: ChatTurnRunnerService } = {};
    const wake = {
      wait: vi.fn(async (ms: number) => {
        waits.push(ms);
        holder.runner?.stop();
      }),
      connected: () => false,
      close: vi.fn(),
    };
    const turns = {
      claimQueuedTurn: vi.fn(async () => null),
      failTurn: vi.fn(async () => undefined),
      settleTurn: vi.fn(async () => undefined),
      queueStats: vi.fn(async () => ({ queued: 0, running: 0, oldestWaitMs: 0, oldestRunMs: 0 })),
    };
    const runner = new ChatTurnRunnerService({
      turns,
      events: { append: vi.fn(async () => 1) } as never,
      openSession: async () => ({ supabase: {} as never, release: vi.fn(async () => undefined) }),
      service: () => ({
        executeTurn: async function* () {
          yield DONE;
        },
      }),
      queue: { poolSize: 1, queueMax: 64, alertPct: 80, metricsMs: 60000 },
      wake,
      sleep: async () => undefined,
    });
    holder.runner = runner;

    await runner.run();

    expect(waits).toEqual([TURN_POLL_MAX_MS]);
  });
});

function executeTurnCount(events: { append: ReturnType<typeof vi.fn> }): number {
  return events.append.mock.calls.filter((call) => call[1]?.type === 'done').length;
}
