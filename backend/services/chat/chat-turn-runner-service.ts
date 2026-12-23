import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type {
  AgentTurnRow,
  ChatAgentRepository,
} from '@/backend/repositories/chat/chat-agent-repository';
import type { AgentTurnEventsRepository } from '@/backend/repositories/chat/agent-turn-events-repository';
import type { AgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import type { ChatAgentEvent } from '@/shared/contracts/chat';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import type { TurnQueueConfig } from '@/shared/contracts/turn-queue';
import type { ChatAgentService } from '@/backend/services/chat/chat-agent-service';
import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';
import { logger } from '@/backend/shared/logger';
import type { TurnWake } from '@/backend/services/chat/turn-wake';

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

/**
 * The idle poll backs off to this when the queue stays empty.
 *
 * One claim per second per runner is a request to PostgREST and a transaction
 * every second of every day, whether or not a member is waiting — on the Free
 * plan that idle cost is the single largest source of requests and disk IO.
 * The first claim after a sleep still runs within `TURN_POLL_MS` when the queue
 * was busy, because a claim resets the delay; only a genuinely idle worker
 * waits longer, and the pg_cron `wake_agent_turns` job still nudges a row that
 * arrives in the meantime.
 */
export const TURN_POLL_MAX_MS = 15_000;

/**
 * The connected wake source's safety-net poll (ADR-0286). Realtime INSERTs on
 * `agent_turns` wake the worker immediately; this only covers a missed event
 * or a socket that silently stopped delivering.
 */
export const TURN_WAKE_FALLBACK_MS = 5 * 60_000;

export interface TurnSettlement {
  ok: boolean;
  text: string;
  /** Generated media the answer carries, so a Telegram door can send it. */
  media?: ChatMedia[];
}

export interface ChatTurnRunnerDeps {
  turns: Pick<ChatAgentRepository, 'claimQueuedTurn' | 'failTurn' | 'settleTurn' | 'queueStats'>;
  events: AgentTurnEventsRepository;
  /** A session minted for the length of one turn, never stored (docs/security.md). */
  openSession(userId: string): Promise<AgentTurnSession | null>;
  service(supabase: SupabaseClient<Database>): Pick<ChatAgentService, 'executeTurn'>;
  /** Deployment numbers, read by config and injected here. */
  queue: TurnQueueConfig;
  /** Realtime wake source for the long-lived worker; absent for the cron path. */
  wake?: TurnWake;
  /**
   * Another door's delivery after a turn ends (ADR 0301): a Telegram turn
   * needs its answer sent back to the chat. Optional so the web path and the
   * existing tests need no delivery, and a failure here never fails the turn.
   */
  onSettled?(turn: AgentTurnRow, result: TurnSettlement): Promise<void>;
  sleep?(ms: number): Promise<void>;
}

export type TurnRunOutcome = 'ran' | 'failed' | 'skipped' | 'idle';

/**
 * The process that owns a turn after its request is gone (ADR-0233 decision 2).
 *
 * Claims are one database statement with `for update skip locked`, so two
 * runners take two different turns. The long-lived loop is a bounded pool:
 * each dispatch excludes the members already in flight, so the first pass
 * takes one turn from each member and four parallel chats cannot starve one
 * chat from another member (#2007). A turn executes into the event buffer;
 * deltas are coalesced on a bounded cadence and the final answer is still the
 * one `chat_messages` row the service writes idempotently.
 */
export class ChatTurnRunnerService {
  private stopping = false;
  private providerFailures = 0;

  constructor(private readonly deps: ChatTurnRunnerDeps) {}

  /** Asks the loop to finish after the turns in flight. */
  stop(): void {
    this.stopping = true;
    this.deps.wake?.close();
  }

  /**
   * One claim and one run. The cron wake and a test call this directly; the
   * process uses the pool below. Exclusions are the fair admission rule.
   */
  async runOnce(excludeMemberIds: string[] = []): Promise<TurnRunOutcome> {
    const turn = await this.deps.turns.claimQueuedTurn(excludeMemberIds);
    if (!turn) return 'idle';
    return this.execute(turn);
  }

  /**
   * The long-lived loop. SIGTERM asks it to stop after the turns in flight, so
   * a queued turn survives a runner restart instead of being lost (#2007).
   */
  async run(): Promise<void> {
    const config = this.deps.queue;
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const active = new Set<Promise<unknown>>();
    const inFlightMembers = new Set<string>();
    let lastMetrics = Date.now();
    let idleDelay = TURN_POLL_MS;

    while (!this.stopping || active.size > 0) {
      // One dispatcher, not N workers racing: a claim adds its member to the
      // exclusion set before the next claim, which is what makes the ordering
      // provably round-robin rather than merely likely.
      while (active.size < config.poolSize && !this.stopping) {
        const turn = await this.deps.turns
          .claimQueuedTurn([...inFlightMembers])
          .catch((error: unknown) => {
            logger.warn('Assistant turn runner claim failed', { error: String(error) });
            return null;
          });
        if (!turn) break;

        idleDelay = TURN_POLL_MS;
        inFlightMembers.add(turn.memberId);
        const task = this.execute(turn).finally(() => {
          inFlightMembers.delete(turn.memberId);
          active.delete(task);
        });
        active.add(task);
      }

      if (Date.now() - lastMetrics >= config.metricsMs) {
        lastMetrics = Date.now();
        await this.logQueueLine(config.poolSize);
      }

      if (active.size === 0) {
        if (this.stopping) break;
        if (this.deps.wake) {
          await this.deps.wake.wait(
            this.deps.wake.connected() ? TURN_WAKE_FALLBACK_MS : TURN_POLL_MAX_MS
          );
          idleDelay = TURN_POLL_MS;
          continue;
        }
        await sleep(idleDelay);
        idleDelay = Math.min(idleDelay * 2, TURN_POLL_MAX_MS);
        continue;
      }
      await Promise.race(active);
    }
  }

  private async logQueueLine(poolSize: number): Promise<void> {
    const stats = await this.deps.turns.queueStats().catch(() => null);
    logger.info('Assistant turn queue', {
      pool: poolSize,
      queued: stats?.queued ?? 0,
      running: stats?.running ?? 0,
      oldestWaitMs: stats?.oldestWaitMs ?? 0,
      oldestRunMs: stats?.oldestRunMs ?? 0,
      providerFailures: this.providerFailures,
    });
  }

  private async execute(turn: AgentTurnRow): Promise<TurnRunOutcome> {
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

  private async runTurn(turn: AgentTurnRow, session: AgentTurnSession): Promise<TurnRunOutcome> {
    let pending = '';
    let lastFlush = Date.now();
    let terminal = false;
    let answer = '';
    let answerMedia: ChatMedia[] | undefined;
    let settled = false;

    const flush = async (): Promise<void> => {
      if (!pending) return;
      const text = pending;
      pending = '';
      lastFlush = Date.now();
      await this.deps.events.append(turn.id, { type: 'delta', text });
    };

    try {
      const service = this.deps.service(session.supabase);
      for await (const event of service.executeTurn(turn, {
        supabase: session.supabase,
        ip: WORKER_IP,
      })) {
        if (event.type === 'delta') {
          pending += event.text;
          if (Date.now() - lastFlush >= TURN_EVENT_FLUSH_MS) await flush();
          continue;
        }
        if (event.type === 'done') {
          terminal = true;
          answer = event.message.body ?? '';
          answerMedia = event.message.media ?? undefined;
        }
        if (event.type === 'error') terminal = true;
        await flush();
        await this.deps.events.append(turn.id, event);
      }
      await flush();

      if (!terminal) {
        this.providerFailures += 1;
        await this.deps.events.append(turn.id, {
          type: 'error',
          error: FAILURE_SENTENCES.provider,
        });
        await this.deps.turns.failTurn(turn.id, {
          error: FAILURE_SENTENCES.provider,
          partialText: '',
        });
        await this.notifySettled(turn, { ok: false, text: '' });
        settled = true;
        return 'failed';
      }

      await this.notifySettled(turn, {
        ok: true,
        text: answer,
        ...(answerMedia && answerMedia.length > 0 ? { media: answerMedia } : {}),
      });
      settled = true;
      return 'ran';
    } catch (error) {
      this.providerFailures += 1;
      pending = '';
      await this.endFailed(turn, error instanceof Error ? error.message : String(error));
      if (!settled) await this.notifySettled(turn, { ok: false, text: '' });
      logger.warn('Assistant turn runner failed', { turn: turn.id, error: String(error) });
      return 'failed';
    }
  }

  private async notifySettled(turn: AgentTurnRow, result: TurnSettlement): Promise<void> {
    if (!this.deps.onSettled) return;
    try {
      await this.deps.onSettled(turn, result);
    } catch (error) {
      logger.warn('Assistant turn delivery failed', { turn: turn.id, error: String(error) });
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
