import type { ChatService } from '@/backend/services/chat/chat-service';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import type { ChatAgentRepository } from '@/backend/repositories/chat/chat-agent-repository';
import type { AgentTurnEventsRepository } from '@/backend/repositories/chat/agent-turn-events-repository';
import type { Reservation } from '@/backend/services/plans/plan-gate';
import { UsageLimitReachedError } from '@/backend/services/plans/usage-service';
import { isTurnCapViolation, isUniqueViolation } from '@/backend/shared/repository-error';
import { logger } from '@/backend/shared/logger';
import { TURN_CONCURRENCY, waitingBand, type TurnQueueConfig } from '@/shared/contracts/turn-queue';
import type { TurnCeilingAlerter } from '@/backend/config/turn-queue-alert';
import {
  allowanceSpentSentence,
  normalizeChatBody,
  type ChatAgentTurnInput,
  type ChatMessage,
} from '@/shared/contracts/chat';
import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';

/**
 * The POST half of a durable turn (ADR-0233 decision 1).
 *
 * Everything that can be refused at once is refused here, before a row exists:
 * the thread's kind, the allowance and the one-open-turn rule. What survives is
 * the member's question, a reserved allowance and a `queued` row. No provider
 * call happens in this request, so closing the tab cannot cancel an answer that
 * has not begun — and a retry carrying the same client id finds its own row.
 */
export interface ChatTurnStartDeps {
  chats: Pick<ChatService, 'getThread' | 'sendMessage' | 'listMessages' | 'createAssistantThread'>;
  agent: Pick<
    ChatAgentRepository,
    | 'allowance'
    | 'startTurn'
    | 'setConversationPhase'
    | 'findTurnByClientId'
    | 'openTurnForThread'
    | 'openTurnCount'
    | 'queueStats'
  >;
  /** The new turn's first frame: the queue's band, in ADR-0172's slot. */
  events: Pick<AgentTurnEventsRepository, 'append'>;
  reserve(userId: string): Promise<Reservation>;
  /** A once-a-day warning when the project ceiling crosses its threshold. */
  alert?: TurnCeilingAlerter;
  /** Deployment numbers, read by config and injected here. */
  queue: TurnQueueConfig;
}

export interface ChatTurnStartResult {
  turnId: string;
  threadId: string;
  message: ChatMessage;
  state: string;
}

export class ChatTurnStartService {
  constructor(private readonly deps: ChatTurnStartDeps) {}

  async start(
    userId: string,
    conversationId: string | null,
    input: ChatAgentTurnInput,
    draft?: { specialistKey: string | null }
  ): Promise<ChatTurnStartResult> {
    const body = normalizeChatBody(input.body ?? '');
    if (!body && (input.attachments?.length ?? 0) === 0) {
      throw new ChatAgentError(400, 'اكتب سؤالك');
    }

    let threadId = conversationId;
    if (threadId) {
      const thread = await this.deps.chats.getThread(userId, threadId);
      if (!thread) throw new ChatAgentError(404, 'المحادثة غير موجودة');
      if (thread.kind !== 'agent') {
        throw new ChatAgentError(400, 'لا يمكن إرسال سؤال إلى هذه المحادثة.');
      }
    } else if (!draft) {
      throw new ChatAgentError(404, 'المحادثة غير موجودة');
    }

    // A retried POST is a reconnect, not a second send. The client id names the
    // question it already wrote, so the same turn id comes back and the thread
    // still holds one bubble.
    if (input.clientId && threadId) {
      const existing = await this.deps.agent.findTurnByClientId(input.clientId, threadId);
      if (existing) {
        const page = await this.deps.chats.listMessages(userId, threadId, null);
        const message = page.messages.find((line) => line.clientId === input.clientId);
        if (!message) throw new ChatAgentError(409, FAILURE_SENTENCES.turnRunning);
        return {
          turnId: existing.id,
          threadId,
          message,
          state: existing.state ?? 'queued',
        };
      }
    }

    // Refuse before writing: a second send must not leave a question bubble the
    // thread cannot answer. A draft has no thread to check yet.
    if (threadId && (await this.deps.agent.openTurnForThread(threadId))) {
      throw new ChatAgentError(409, FAILURE_SENTENCES.turnRunning);
    }

    const allowance = await this.deps.agent.allowance(userId);
    if (
      allowance.member.used >= allowance.member.cap ||
      allowance.project.used >= allowance.project.limit
    ) {
      throw new ChatAgentError(402, allowanceSpentSentence(allowance.resetsAt));
    }

    const queue = this.deps.queue;
    const stats = await this.deps.agent.queueStats();

    // Backpressure before the reservation: a full queue must not spend a
    // member's turn on a row that would sit for an hour. The allowance sentence
    // is the one the composer already owns (#1456).
    if (stats.queued + stats.running >= queue.queueMax) {
      throw new ChatAgentError(429, allowanceSpentSentence(allowance.resetsAt));
    }

    // The per-member semaphore is checked here, at enqueue, not at claim: the
    // daily pool is the meter and four parallel Pro chats are four slots.
    const cap = allowance.plan === 'pro' ? TURN_CONCURRENCY.pro : TURN_CONCURRENCY.free;
    if ((await this.deps.agent.openTurnCount(userId)) >= cap) {
      throw new ChatAgentError(429, FAILURE_SENTENCES.busy);
    }

    // The ceiling is a circuit breaker, not a ration (#2005). One warning and
    // one operator alert a day when a turn crosses the threshold.
    if (allowance.project.used + 1 >= Math.ceil((allowance.project.limit * queue.alertPct) / 100)) {
      this.deps.alert?.({
        used: allowance.project.used + 1,
        limit: allowance.project.limit,
        resetsAt: allowance.resetsAt,
      });
    }

    let reservation: Reservation;
    try {
      reservation = await this.deps.reserve(userId);
    } catch (error) {
      if (error instanceof UsageLimitReachedError) {
        const spent = await this.deps.agent.allowance(userId);
        throw new ChatAgentError(402, allowanceSpentSentence(spent.resetsAt));
      }
      throw error;
    }

    try {
      // The conversation is created here, after every refusal, in the same
      // request as its first message. An abandoned draft therefore writes no
      // row at all, and a refused first send leaves no empty thread behind.
      if (draft) {
        const started = await this.deps.chats.createAssistantThread(userId, draft.specialistKey);
        threadId = started.conversationId;
      }
      if (!threadId) throw new ChatAgentError(500, 'تعذّر بدء المحادثة.');

      // The question is written before the turn is opened, so a thread reopened
      // a millisecond later already shows what the member asked.
      const message = await this.deps.chats.sendMessage(userId, threadId, {
        body: body || 'أرسل ملفاً',
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        ...(input.clientId ? { clientId: input.clientId } : {}),
      });

      const turnId = await this.deps.agent.startTurn(threadId, userId, body, {
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        ...(input.screen ? { screen: input.screen } : {}),
        ...(input.clientId ? { clientId: input.clientId } : {}),
      });
      await this.deps.agent.setConversationPhase(threadId, 'waiting');
      // The column draws the phase on a reload; this frame changes it live in
      // the thread that is already open. The band is deliberately coarse.
      await this.deps.events
        .append(turnId, {
          type: 'phase',
          phase: 'waiting',
          band: waitingBand(stats.queued, queue.poolSize),
        })
        .catch((error: unknown) => {
          logger.warn('Assistant turn waiting phase could not be buffered', {
            turn: turnId,
            error: String(error),
          });
        });

      return { turnId, threadId, message, state: 'queued' };
    } catch (error) {
      // A unique violation here is the advisory lock's durable form: this
      // thread already has a turn open, and the composer owns that sentence.
      // The question may have been written before the turn row was refused. The
      // allowance still has to be given back, or a refused send costs a turn —
      // including the refusal a second send in the same thread gets.
      await reservation.release().catch((releaseError: unknown) => {
        logger.warn('Assistant turn allowance could not be released', {
          error: String(releaseError),
        });
      });
      if (isUniqueViolation(error)) {
        throw new ChatAgentError(409, FAILURE_SENTENCES.turnRunning);
      }
      if (isTurnCapViolation(error)) {
        throw new ChatAgentError(429, FAILURE_SENTENCES.busy);
      }
      throw error;
    }
  }
}
