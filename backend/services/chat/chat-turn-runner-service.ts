import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type {
  AgentTurnRow,
  ChatAgentRepository,
} from '@/backend/repositories/chat/chat-agent-repository';
import type { AgentTurnEventsRepository } from '@/backend/repositories/chat/agent-turn-events-repository';
import type { AgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import type { ChatAgentEvent } from '@/shared/contracts/chat';
import type { ChatAgentService } from '@/backend/services/chat/chat-agent-service';
import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';
import { logger } from '@/backend/shared/logger';

/** The address a runner's tools see. It is never a browser's. */
const WORKER_IP = 'worker';

/**
 * One text row per 1.5 seconds, not one per token (ADR-0233 decision 4). A
 * sixty-second turn can therefore write at most forty text rows, and a reader
 * that reconnects after a crash loses at most the last interval of text.
 */
export const TURN_EVENT_FLUSH_MS = 1500;

/** The idle poll: a queued turn is visible to the worker within a second. */
export const TURN_POLL_MS = 1000;

export interface ChatTurnRunnerDeps {
  turns: Pick<ChatAgentRepository, 'claimQueuedTurn' | 'failTurn' | 'settleTurn'>;
  events: AgentTurnEventsRepository;
  /** A session minted for the length of one turn, never stored (docs/security.md). */
  openSession(userId: string): Promise<AgentTurnSession | null>;
  service(supabase: SupabaseClient<Database>): Pick<ChatAgentService, 'resume'>;
  sleep?(ms: number): Promise<void>;
}

export type TurnRunOutcome = 'ran' | 'failed' | 'skipped' | 'idle';

/**
 * The process that owns a turn after its request is gone (ADR-0233 decision 2).
 *
 * A claim is one database statement with `for update skip locked`, so two
 * runners take two different turns. The turn is executed into the event buffer:
 * deltas are coalesced on a bounded cadence, and every discrete event gets its
 * own row. The final answer is still the one `chat_messages` row the service
 * writes, idempotently, so a runner that died and came back cannot post twice.
 */
export class ChatTurnRunnerService {
  private stopping = false;

  constructor(private readonly deps: ChatTurnRunnerDeps) {}

  /** Asks the loop to finish after the turn in flight. */
  stop(): void {
    this.stopping = true;
  }

  /** One claim and one run. A test calls this directly; the process loops it. */
  async runOnce(): Promise<TurnRunOutcome> {
    const turn = await this.deps.turns.claimQueuedTurn();
    if (!turn) return 'idle';

    const session = await this.deps.openSession(turn.memberId);
    if (!session) {
      await this.endFailed(turn, 'جلسة العضو غير متاحة.');
      logger.warn('Assistant turn could not open a session', { turn: turn.id });
      return 'skipped';
    }

    try {
      return await this.runTurn(turn, session);
    } finally {
      await session.release().catch(() => undefined);
    }
  }

  /** The long-lived loop. SIGTERM asks it to stop after the current turn. */
  async run(): Promise<void> {
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    while (!this.stopping) {
      const outcome = await this.runOnce().catch((error: unknown) => {
        logger.warn('Assistant turn runner claim failed', { error: String(error) });
        return 'skipped' as const;
      });
      if (outcome === 'idle') await sleep(TURN_POLL_MS);
    }
  }

  private async runTurn(turn: AgentTurnRow, session: AgentTurnSession): Promise<TurnRunOutcome> {
    let pending = '';
    let lastFlush = Date.now();
    let terminal = false;

    const flush = async (): Promise<void> => {
      if (!pending) return;
      const text = pending;
      pending = '';
      lastFlush = Date.now();
      await this.deps.events.append(turn.id, { type: 'delta', text });
    };

    try {
      const service = this.deps.service(session.supabase);
      for await (const event of service.resume(turn, {
        supabase: session.supabase,
        ip: WORKER_IP,
      })) {
        if (event.type === 'delta') {
          pending += event.text;
          if (Date.now() - lastFlush >= TURN_EVENT_FLUSH_MS) await flush();
          continue;
        }
        if (event.type === 'done' || event.type === 'error') terminal = true;
        await flush();
        await this.deps.events.append(turn.id, event);
      }
      await flush();

      if (!terminal) {
        await this.deps.events.append(turn.id, {
          type: 'error',
          error: FAILURE_SENTENCES.provider,
        });
        await this.deps.turns.failTurn(turn.id, {
          error: FAILURE_SENTENCES.provider,
          partialText: '',
        });
        return 'failed';
      }

      return 'ran';
    } catch (error) {
      pending = '';
      await this.endFailed(turn, error instanceof Error ? error.message : String(error));
      logger.warn('Assistant turn runner failed', { turn: turn.id, error: String(error) });
      return 'failed';
    }
  }

  private async endFailed(turn: AgentTurnRow, reason: string): Promise<void> {
    const error: ChatAgentEvent = { type: 'error', error: reason };
    await this.deps.events.append(turn.id, error).catch(() => undefined);
    await this.deps.turns
      .failTurn(turn.id, { error: reason, partialText: '' })
      .catch(() => undefined);
  }
}
