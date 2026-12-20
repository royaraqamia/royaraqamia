import type { ChatAgentEvent, ChatMessage } from '@/shared/contracts/chat';
import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';
import type { AgentTurnEventsRepository } from '@/backend/repositories/chat/agent-turn-events-repository';
import type { TurnWake } from '@/backend/services/chat/turn-wake';

/** The route ceiling: a stuck turn still closes after ten minutes (ADR-0233). */
export const TURN_STREAM_DEADLINE_MS = 10 * 60_000;

/**
 * The connected wake source's safety-net poll (ADR-0292). Realtime events wake
 * the reader immediately; this only covers a missed event or a silently dead
 * socket, so an idle open turn makes no requests while it is connected.
 */
export const TURN_EVENT_WAKE_FALLBACK_MS = 5 * 60_000;

/** The fallback interval while the Realtime socket is disconnected. */
export const TURN_EVENT_DISCONNECTED_POLL_MS = 5_000;

/** One page of the durable buffer, matching the repository's own read limit. */
export const TURN_EVENT_TAIL_LIMIT = 500;

const TERMINAL_STATES = ['settled', 'failed', 'cancelled'] as const;
type TerminalTurnState = (typeof TERMINAL_STATES)[number];

function isTerminalTurnState(state: string | null): state is TerminalTurnState {
  return state !== null && (TERMINAL_STATES as readonly string[]).includes(state);
}

export interface TurnTailDeps {
  turnId: string;
  /** Where the client's Last-Event-ID or ?after= left off. */
  cursor: number;
  events: Pick<AgentTurnEventsRepository, 'readTail'>;
  wake: TurnWake;
  /** The stored answer, used only when a terminal turn has no buffered terminal frame. */
  latestAnswer(): Promise<ChatMessage | null>;
  now?(): number;
  deadlineMs?: number;
  fallbackMs?: number;
  disconnectedPollMs?: number;
  signal?: AbortSignal;
}

export interface TurnTailFrame {
  /** The SSE cursor; absent for a synthesized terminal frame. */
  seq?: number;
  event: ChatAgentEvent;
}

/**
 * Tail one turn's durable buffer (ADR-0292).
 *
 * A Realtime INSERT on `agent_turn_events` (or an UPDATE on the turn's state)
 * wakes this generator, which then reads events after the cursor and the turn
 * state in one RPC. While the channel is connected an idle turn polls only at
 * the five-minute safety net; a disconnected socket falls back to the wider
 * fallback read instead of the old 800 ms loop.
 */
export async function* tailTurnEvents(deps: TurnTailDeps): AsyncGenerator<TurnTailFrame> {
  const now = deps.now ?? Date.now;
  const deadline = now() + (deps.deadlineMs ?? TURN_STREAM_DEADLINE_MS);
  const fallbackMs = deps.fallbackMs ?? TURN_EVENT_WAKE_FALLBACK_MS;
  const disconnectedPollMs = deps.disconnectedPollMs ?? TURN_EVENT_DISCONNECTED_POLL_MS;
  let cursor = deps.cursor;

  while (!deps.signal?.aborted) {
    if (now() >= deadline) return;

    const tail = await deps.events.readTail(deps.turnId, cursor, TURN_EVENT_TAIL_LIMIT);
    let sawTerminal = false;
    for (const row of tail.events) {
      if (row.seq <= cursor) continue;
      cursor = row.seq;
      yield { seq: row.seq, event: row.event };
      if (row.event.type === 'done' || row.event.type === 'error') sawTerminal = true;
    }
    if (sawTerminal) return;

    if (isTerminalTurnState(tail.turnState)) {
      const terminal = await synthesizedTerminal(tail.turnState, deps.latestAnswer);
      if (terminal) yield { seq: undefined, event: terminal };
      return;
    }

    if (deps.signal?.aborted || now() >= deadline) return;

    // A full page means more events are already waiting: drain it before sleeping.
    if (tail.events.length >= TURN_EVENT_TAIL_LIMIT) continue;

    const remaining = deadline - now();
    if (remaining <= 0) return;
    const interval = deps.wake.connected() ? fallbackMs : disconnectedPollMs;
    const waitMs = Math.max(1, Math.min(remaining, interval));
    await deps.wake.wait(waitMs);
  }
}

/**
 * A turn settled by an older runner or the stale wake may have no buffered
 * terminal. It still closes with one sentence, never a stream that hangs on an
 * already finished turn.
 */
async function synthesizedTerminal(
  state: TerminalTurnState,
  latestAnswer: () => Promise<ChatMessage | null>
): Promise<ChatAgentEvent | null> {
  if (state === 'settled') {
    const answer = await latestAnswer();
    return answer ? { type: 'done', message: answer } : null;
  }
  const error = state === 'cancelled' ? 'أوقف العضو الردّ.' : FAILURE_SENTENCES.provider;
  return { type: 'error', error };
}
