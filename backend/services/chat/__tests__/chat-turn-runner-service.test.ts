import { describe, expect, it, vi } from 'vitest';

import type { AgentTurnRow } from '@/backend/repositories/chat/chat-agent-repository';
import { ChatTurnRunnerService } from '@/backend/services/chat/chat-turn-runner-service';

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

const DONE = { type: 'done', message: { id: 'message-1' } } as never;

function make(
  overrides: {
    turn?: AgentTurnRow | null;
    session?: unknown;
    events?: unknown[];
    fail?: boolean;
  } = {}
) {
  const events = {
    append: vi.fn(async () => 1),
    readAfter: vi.fn(async () => []),
    latestSeq: vi.fn(async () => 0),
  };
  const turns = {
    claimQueuedTurn: vi.fn(async () => (overrides.turn === undefined ? TURN : overrides.turn)),
    failTurn: vi.fn(async () => undefined),
    settleTurn: vi.fn(async () => undefined),
  };
  const session = {
    supabase: {} as never,
    release: vi.fn(async () => undefined),
  };
  const resume = vi.fn(async function* (_turn: unknown) {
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
    service: () => ({ resume }) as never,
    sleep: async () => undefined,
  });
  return { runner, events, turns, session, resume };
}

describe('the durable turn runner (ADR-0233)', () => {
  it('claims one turn, coalesces deltas into a row, and keeps the terminal event', async () => {
    const { runner, events, session, resume } = make();

    const outcome = await runner.runOnce();

    expect(outcome).toBe('ran');
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume.mock.calls[0]?.[0]).toBe(TURN);
    // Two deltas from the model become one buffer row; the card and the ending
    // keep one row each.
    expect(events.append).toHaveBeenCalledTimes(2);
    expect(events.append).toHaveBeenNthCalledWith(1, TURN.id, {
      type: 'delta',
      text: 'مرحبا بالعالم',
    });
    expect(events.append).toHaveBeenNthCalledWith(2, TURN.id, DONE);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it('does not claim when the queue is empty', async () => {
    const { runner, events, turns } = make({ turn: null });

    expect(await runner.runOnce()).toBe('idle');
    expect(turns.claimQueuedTurn).toHaveBeenCalledTimes(1);
    expect(events.append).not.toHaveBeenCalled();
  });

  it('fails the turn and writes a terminal sentence when no session can be minted', async () => {
    const { runner, events, turns, resume } = make({ session: null });

    expect(await runner.runOnce()).toBe('skipped');
    expect(resume).not.toHaveBeenCalled();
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
