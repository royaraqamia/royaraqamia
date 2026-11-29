import type { ChatService } from '@/backend/services/chat/chat-service';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import type { ChatAgentRepository } from '@/backend/repositories/chat/chat-agent-repository';
import type { Reservation } from '@/backend/services/plans/plan-gate';
import { UsageLimitReachedError } from '@/backend/services/plans/usage-service';
import { isUniqueViolation } from '@/backend/shared/repository-error';
import { logger } from '@/backend/shared/logger';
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
  chats: Pick<ChatService, 'getThread' | 'sendMessage' | 'listMessages'>;
  agent: Pick<
    ChatAgentRepository,
    'allowance' | 'startTurn' | 'setConversationPhase' | 'findTurnByClientId' | 'openTurnForThread'
  >;
  reserve(userId: string): Promise<Reservation>;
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
    conversationId: string,
    input: ChatAgentTurnInput
  ): Promise<ChatTurnStartResult> {
    const body = normalizeChatBody(input.body ?? '');
    if (!body && (input.attachments?.length ?? 0) === 0) {
      throw new ChatAgentError(400, 'اكتب سؤالك');
    }

    const thread = await this.deps.chats.getThread(userId, conversationId);
    if (!thread) throw new ChatAgentError(404, 'المحادثة غير موجودة');
    if (thread.kind !== 'agent') {
      throw new ChatAgentError(400, 'لا يمكن إرسال سؤال إلى هذه المحادثة.');
    }

    // A retried POST is a reconnect, not a second send. The client id names the
    // question it already wrote, so the same turn id comes back and the thread
    // still holds one bubble.
    if (input.clientId) {
      const existing = await this.deps.agent.findTurnByClientId(input.clientId, conversationId);
      if (existing) {
        const page = await this.deps.chats.listMessages(userId, conversationId, null);
        const message = page.messages.find((line) => line.clientId === input.clientId);
        if (!message) throw new ChatAgentError(409, FAILURE_SENTENCES.turnRunning);
        return {
          turnId: existing.id,
          threadId: conversationId,
          message,
          state: existing.state ?? 'queued',
        };
      }
    }

    // Refuse before writing: a second send must not leave a question bubble the
    // thread cannot answer. The unique partial index is the backstop if a
    // concurrent POST slips between this read and the insert.
    if (await this.deps.agent.openTurnForThread(conversationId)) {
      throw new ChatAgentError(409, FAILURE_SENTENCES.turnRunning);
    }

    const allowance = await this.deps.agent.allowance(userId);
    if (
      allowance.member.used >= allowance.member.cap ||
      allowance.project.used >= allowance.project.limit
    ) {
      throw new ChatAgentError(402, allowanceSpentSentence(allowance.resetsAt));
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
      // The question is written before the turn is opened, so a thread reopened
      // a millisecond later already shows what the member asked.
      const message = await this.deps.chats.sendMessage(userId, conversationId, {
        body: body || 'أرسل ملفاً',
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        ...(input.clientId ? { clientId: input.clientId } : {}),
      });

      const turnId = await this.deps.agent.startTurn(conversationId, userId, body, {
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        ...(input.screen ? { screen: input.screen } : {}),
        ...(input.clientId ? { clientId: input.clientId } : {}),
      });
      await this.deps.agent.setConversationPhase(conversationId, 'waiting');

      return { turnId, threadId: conversationId, message, state: 'queued' };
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
      throw error;
    }
  }
}
