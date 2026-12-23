import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { TelegramBotClient } from '@/backend/clients/telegram/telegram-bot-client';
import type { Database } from '@/backend/models/database.types';
import type {
  TelegramOutboxRecord,
  TelegramRepository,
  TelegramUpdateRecord,
} from '@/backend/repositories/telegram/telegram-repository';
import type { AgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import type { TelegramLinkService } from '@/backend/services/telegram/telegram-link-service';
import { TELEGRAM_DOOR_COPY } from '@/backend/services/telegram/telegram-door-copy';
import { logger } from '@/backend/shared/logger';

export interface TelegramDoorDeps {
  repo: TelegramRepository;
  link: Pick<TelegramLinkService, 'redeem'>;
  bot: TelegramBotClient;
  /** A session minted for one action, never stored (ADR-0125). */
  openSession(userId: string): Promise<AgentTurnSession | null>;
  /** The member's idempotent general assistant thread (ADR-0301 decision 3). */
  ensureAssistantThread(supabase: SupabaseClient<Database>, userId: string): Promise<string>;
  /** Writes the question and opens the durable turn; returns the turn id. */
  startTurn(
    supabase: SupabaseClient<Database>,
    userId: string,
    conversationId: string,
    body: string,
    clientId: string
  ): Promise<string>;
  /** Stops the open turn in the general thread, if there is one. */
  stopTurn(userId: string): Promise<boolean>;
  now?(): Date;
}

export interface TelegramDoorDrainResult {
  processed: number;
  sent: number;
}

const MAX_OUTBOX_ATTEMPTS = 5;
const OUTBOX_RETRY_BASE_MS = 30_000;

/**
 * A stable UUID for an update's question. `chat_messages.client_id` is a UUID
 * column, so the Telegram update id is hashed into one instead of passing a
 * `telegram:<id>` string; the same update always yields the same UUID, which
 * keeps the send idempotent across a retry.
 */
export function telegramClientId(updateId: number): string {
  const hex = createHash('sha256').update(`telegram:${updateId}`).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

interface ParsedCommand {
  command: string;
  payload: string;
}

/** `/start <code>` and `/stop@bot` are commands; everything else is text. */
export function parseTelegramCommand(body: string): ParsedCommand | null {
  const trimmed = body.trim();
  if (!trimmed.startsWith('/')) return null;
  const [head = '', ...rest] = trimmed.split(/\s+/);
  const command = head.slice(1).split('@')[0]?.toLowerCase() ?? '';
  if (!command) return null;
  return { command, payload: rest.join(' ').trim() };
}

/**
 * The member door's worker (ADR 0301): turn stored updates into turns, turn
 * settled turns into outbox rows, and hand outbox rows to the Bot API. The
 * webhook never reaches any of this; it only stores and rings the doorbell.
 */
export class TelegramDoorService {
  constructor(private readonly deps: TelegramDoorDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** One wake: answer stored updates, then send due outbox rows. */
  async drain(updateLimit = 10, outboxLimit = 20): Promise<TelegramDoorDrainResult> {
    let processed = 0;
    for (let index = 0; index < updateLimit; index += 1) {
      const outcome = await this.processNextUpdate();
      if (outcome === 'idle') break;
      if (outcome === 'done') processed += 1;
    }
    const sent = await this.deliverOutbox(outboxLimit);
    return { processed, sent };
  }

  async processNextUpdate(): Promise<'done' | 'retrying' | 'idle'> {
    const update = await this.deps.repo.claimUpdate();
    if (!update) return 'idle';
    return this.handleUpdate(update);
  }

  private async handleUpdate(update: TelegramUpdateRecord): Promise<'done' | 'retrying'> {
    const body = update.body.trim();
    if (!body) {
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    }

    const parsed = parseTelegramCommand(body);
    if (parsed?.command === 'start') {
      return this.handleStart(update, parsed.payload);
    }

    const link = await this.deps.repo.findLinkByChat(update.chatId);
    if (!link) {
      await this.reply(update.chatId, TELEGRAM_DOOR_COPY.notLinked);
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    }
    if (link.telegramUserId !== update.telegramUserId) {
      // A chat whose member does not match the stored link is never the link's
      // owner: refuse without touching the member's thread or data.
      await this.reply(update.chatId, TELEGRAM_DOOR_COPY.notLinked);
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    }

    if (parsed?.command === 'unlink') {
      await this.reply(update.chatId, TELEGRAM_DOOR_COPY.unlinkGuidance);
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    }

    if (parsed?.command === 'stop') {
      const stopped = await this.deps.stopTurn(link.userId).catch((error: unknown) => {
        logger.warn('Telegram stop request failed', { error: String(error) });
        return false;
      });
      await this.reply(
        update.chatId,
        stopped ? TELEGRAM_DOOR_COPY.stopStopped : TELEGRAM_DOOR_COPY.stopNone
      );
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    }

    return this.startTurnFor(update, link.userId, body);
  }

  private async handleStart(update: TelegramUpdateRecord, payload: string): Promise<'done'> {
    if (!payload) {
      await this.reply(update.chatId, TELEGRAM_DOOR_COPY.startGuidance);
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    }

    const redeemed = await this.deps.link.redeem(payload, {
      telegramUserId: update.telegramUserId,
      chatId: update.chatId,
      username: update.username,
    });
    if (!redeemed.ok) {
      await this.reply(
        update.chatId,
        redeemed.reason === 'conflict'
          ? TELEGRAM_DOOR_COPY.linkConflict
          : TELEGRAM_DOOR_COPY.linkInvalid
      );
    } else {
      await this.reply(update.chatId, TELEGRAM_DOOR_COPY.linkSuccess);
    }
    await this.deps.repo.markUpdateProcessed(update.updateId);
    return 'done';
  }

  private async startTurnFor(
    update: TelegramUpdateRecord,
    userId: string,
    body: string
  ): Promise<'done' | 'retrying'> {
    const session = await this.deps.openSession(userId);
    if (!session) {
      logger.warn('Telegram update could not open a session', { update: update.updateId });
      return 'retrying';
    }

    try {
      const conversationId = await this.deps.ensureAssistantThread(session.supabase, userId);
      const turnId = await this.deps.startTurn(
        session.supabase,
        userId,
        conversationId,
        body,
        telegramClientId(update.updateId)
      );
      await this.deps.repo.setUpdateTurn(update.updateId, turnId);
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    } catch (error) {
      if (error instanceof ChatAgentError) {
        // Allowance spent, a turn already running, a busy queue: the member
        // gets the same sentence the app would show, not a silent drop.
        await this.reply(update.chatId, error.message);
        await this.deps.repo.markUpdateProcessed(update.updateId);
        return 'done';
      }
      logger.warn('Telegram update could not start a turn', {
        update: update.updateId,
        error: String(error),
      });
      return 'retrying';
    } finally {
      await session.release().catch(() => undefined);
    }
  }

  /**
   * Turns the runner's settled answer into one outbox row. Called after a turn
   * ends; a turn that did not come from Telegram is ignored.
   */
  async replyForTurn(turnId: string, result: { ok: boolean; text: string }): Promise<void> {
    const update = await this.deps.repo.findUpdateByTurnId(turnId);
    if (!update || update.answerSentAt) return;

    const body = result.ok ? result.text.trim() : TELEGRAM_DOOR_COPY.turnFailed;
    if (body) {
      await this.deps.repo.enqueueOutbox(update.chatId, body);
    }
    await this.deps.repo.markAnswerSent(update.updateId);
    await this.wake();
  }

  /** Opt-in delivery of a reminder or scheduled result to the linked chat. */
  async notifyUser(userId: string, body: string): Promise<boolean> {
    const text = body.trim();
    if (!text) return false;
    const link = await this.deps.repo.findLinkByUser(userId);
    if (!link || !link.deliverReminders) return false;
    await this.deps.repo.enqueueOutbox(link.chatId, text);
    await this.wake();
    return true;
  }

  async deliverOutbox(limit = 20): Promise<number> {
    let claimed: TelegramOutboxRecord[];
    try {
      claimed = await this.deps.repo.claimOutbox(limit);
    } catch (error) {
      logger.warn('Telegram outbox could not be claimed', { error: String(error) });
      return 0;
    }

    let sent = 0;
    for (const row of claimed) {
      const outcome = await this.deps.bot.sendMessage(row.chatId, row.body);
      const attempts = row.attempts + 1;
      try {
        if (outcome === 'ok') {
          await this.deps.repo.markOutboxSent(row.id);
          sent += 1;
        } else if (outcome === 'failed' || attempts >= MAX_OUTBOX_ATTEMPTS) {
          await this.deps.repo.markOutboxFailed(row.id, attempts);
          logger.warn('Telegram outbox row failed', { id: row.id, outcome, attempts });
        } else {
          const delay = Math.min(OUTBOX_RETRY_BASE_MS * 2 ** (attempts - 1), 15 * 60_000);
          await this.deps.repo.markOutboxRetry(
            row.id,
            attempts,
            new Date(this.now().getTime() + delay).toISOString()
          );
        }
      } catch (error) {
        logger.warn('Telegram outbox row could not be updated', {
          id: row.id,
          error: String(error),
        });
      }
    }
    return sent;
  }

  private async reply(chatId: number, body: string): Promise<void> {
    await this.deps.repo.enqueueOutbox(chatId, body);
  }

  private async wake(): Promise<void> {
    await this.deps.repo.wakeDoor().catch((error: unknown) => {
      logger.warn('Telegram doorbell could not be rung', { error: String(error) });
    });
  }
}
