import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { TelegramBotClient } from '@/backend/clients/telegram/telegram-bot-client';
import type { Database } from '@/backend/models/database.types';
import type {
  TelegramOutboxMedia,
  TelegramOutboxRecord,
  TelegramRepository,
  TelegramUpdateRecord,
} from '@/backend/repositories/telegram/telegram-repository';
import type { AgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import type { TelegramLinkService } from '@/backend/services/telegram/telegram-link-service';
import { TELEGRAM_DOOR_COPY } from '@/backend/services/telegram/telegram-door-copy';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import {
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_ATTACHMENTS_BUCKET,
  CHAT_VOICE_NOTE_MAX_BYTES,
  CHAT_VOICE_NOTE_MAX_MS,
} from '@/shared/contracts/chat-constants';
import type { ChatAttachmentInput } from '@/shared/contracts/chat';
import { logger } from '@/backend/shared/logger';

export interface TelegramDoorDeps {
  repo: TelegramRepository;
  link: Pick<TelegramLinkService, 'redeem'>;
  bot: TelegramBotClient;
  /** Bytes of a stored chat attachment, for outbound media delivery. */
  downloadAttachment?(storagePath: string): Promise<Uint8Array | null>;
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
    clientId: string,
    attachments?: ChatAttachmentInput[]
  ): Promise<string>;
  /** Stops the open turn in the general thread, if there is one. */
  stopTurn(userId: string): Promise<boolean>;
  /** The member's own confirmation of a proposal, under their minted session. */
  confirmAction(
    supabase: SupabaseClient<Database>,
    userId: string,
    conversationId: string,
    actionId: string
  ): Promise<ChatAgentAction>;
  /** Declining a proposal: the row becomes rejected and nothing runs. */
  rejectAction(
    supabase: SupabaseClient<Database>,
    userId: string,
    conversationId: string,
    actionId: string
  ): Promise<ChatAgentAction>;
  now?(): Date;
}

export interface TelegramDoorDrainResult {
  processed: number;
  callbacks: number;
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
export interface ParsedActionCallback {
  actionId: string;
  decision: 'confirm' | 'reject';
}

/** `a:c:<uuid>` is confirm and `a:r:<uuid>` is reject; anything else is ignored. */
export function parseActionCallback(data: string): ParsedActionCallback | null {
  const match = /^a:([cr]):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
    data.trim()
  );
  if (!match) return null;
  const decision = match[1]?.toLowerCase() === 'c' ? 'confirm' : 'reject';
  return { actionId: match[2] ?? '', decision };
}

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

  /** One wake: answer buttons, then stored updates, then due outbox rows. */
  async drain(updateLimit = 10, outboxLimit = 20): Promise<TelegramDoorDrainResult> {
    let callbacks = 0;
    for (let index = 0; index < updateLimit; index += 1) {
      const outcome = await this.processNextCallback();
      if (outcome === 'idle') break;
      if (outcome === 'done') callbacks += 1;
    }

    let processed = 0;
    for (let index = 0; index < updateLimit; index += 1) {
      const outcome = await this.processNextUpdate();
      if (outcome === 'idle') break;
      if (outcome === 'done') processed += 1;
    }
    const sent = await this.deliverOutbox(outboxLimit);
    return { processed, callbacks, sent };
  }

  /** One button tap: resolve the proposal as the linked member, then report. */
  async processNextCallback(): Promise<'done' | 'retrying' | 'idle'> {
    const callback = await this.deps.repo.claimCallback();
    if (!callback) return 'idle';

    const parsed = parseActionCallback(callback.data);
    if (!parsed) {
      await this.deps.repo.markCallbackProcessed(callback.callbackId);
      return 'done';
    }

    const link = await this.deps.repo.findLinkByChat(callback.chatId);
    if (!link || link.telegramUserId !== callback.telegramUserId) {
      await this.reply(callback.chatId, TELEGRAM_DOOR_COPY.notLinked);
      await this.deps.repo.markCallbackProcessed(callback.callbackId);
      return 'done';
    }

    const target = await this.deps.repo.findActionConversation(parsed.actionId);
    if (!target) {
      await this.finishCallback(callback, TELEGRAM_DOOR_COPY.actionUnavailable);
      return 'done';
    }
    if (target.status !== 'proposed') {
      await this.finishCallback(callback, TELEGRAM_DOOR_COPY.actionAlreadyResolved);
      return 'done';
    }

    const session = await this.deps.openSession(link.userId);
    if (!session) return 'retrying';

    let notice: string;
    let confirmedMedia: TelegramOutboxMedia[] = [];
    let confirmedMarkup: Record<string, unknown> | undefined;
    try {
      const generalThread = await this.deps.ensureAssistantThread(session.supabase, link.userId);
      if (generalThread !== target.conversationId) {
        notice = TELEGRAM_DOOR_COPY.actionUnavailable;
      } else if (parsed.decision === 'reject') {
        await this.deps.rejectAction(
          session.supabase,
          link.userId,
          target.conversationId,
          parsed.actionId
        );
        notice = TELEGRAM_DOOR_COPY.actionRejected;
      } else {
        const action = await this.deps.confirmAction(
          session.supabase,
          link.userId,
          target.conversationId,
          parsed.actionId
        );
        if (action.status === 'applied') {
          notice = TELEGRAM_DOOR_COPY.actionApplied;
          const consentUrl = consentUrlOf(action);
          if (consentUrl) {
            // An app connection finishes in the member's own browser: the bot
            // hands them the consent link as a Telegram URL button and never
            // receives the code or token itself (ADR-0180, ADR-0301).
            notice = TELEGRAM_DOOR_COPY.connectLinkReady;
            confirmedMarkup = {
              inline_keyboard: [[{ text: TELEGRAM_DOOR_COPY.openConnectButton, url: consentUrl }]],
            };
          }
          const media = await this.deps.repo
            .actionMessageMedia(parsed.actionId)
            .catch(() => [] as ChatMedia[]);
          confirmedMedia = outboxMediaFrom(media);
        } else {
          const reason = action.result?.error;
          notice =
            typeof reason === 'string' && reason.trim()
              ? reason.trim()
              : TELEGRAM_DOOR_COPY.actionFailed;
        }
      }
    } catch (error) {
      if (error instanceof ChatAgentError) {
        notice = error.message;
      } else {
        logger.warn('Telegram callback could not be resolved', {
          callback: callback.callbackId,
          error: String(error),
        });
        return 'retrying';
      }
    } finally {
      await session.release().catch(() => undefined);
    }

    await this.finishCallback(callback, notice, confirmedMedia, confirmedMarkup);
    return 'done';
  }

  /** Removes the buttons from the card and sends the one-line outcome. */
  private async finishCallback(
    callback: { callbackId: string; chatId: number; messageId: number | null },
    notice: string,
    media: TelegramOutboxMedia[] = [],
    replyMarkup?: Record<string, unknown>
  ): Promise<void> {
    if (callback.messageId !== null) {
      await this.deps.bot
        .clearInlineKeyboard(callback.chatId, callback.messageId)
        .catch(() => undefined);
    }
    if (media.length > 0 || replyMarkup) {
      await this.deps.repo.enqueueOutbox(callback.chatId, notice, replyMarkup, media);
    } else {
      await this.reply(callback.chatId, notice);
    }
    await this.deps.repo.markCallbackProcessed(callback.callbackId);
  }

  async processNextUpdate(): Promise<'done' | 'retrying' | 'idle'> {
    const update = await this.deps.repo.claimUpdate();
    if (!update) return 'idle';
    return this.handleUpdate(update);
  }

  private async handleUpdate(update: TelegramUpdateRecord): Promise<'done' | 'retrying'> {
    const body = update.body.trim();
    const hasMedia = Boolean(update.mediaKind && update.fileId);
    if (!body && !hasMedia) {
      await this.deps.repo.markUpdateProcessed(update.updateId);
      return 'done';
    }

    const parsed = body ? parseTelegramCommand(body) : null;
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
      const attachments: ChatAttachmentInput[] = [];
      if (update.mediaKind && update.fileId) {
        const prepared = await this.prepareAttachment(
          session.supabase,
          conversationId,
          update,
          body
        );
        if (!prepared.ok) {
          await this.reply(update.chatId, prepared.notice);
          await this.deps.repo.markUpdateProcessed(update.updateId);
          return 'done';
        }
        attachments.push(prepared.attachment);
      }
      const turnId = await this.deps.startTurn(
        session.supabase,
        userId,
        conversationId,
        body,
        telegramClientId(update.updateId),
        attachments.length > 0 ? attachments : undefined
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
   * Downloads the Telegram voice note or photo, stores it in the same private
   * chat-attachments bucket the site uses, and hands the turn the same
   * attachment input a browser upload produces.
   */
  private async prepareAttachment(
    supabase: SupabaseClient<Database>,
    conversationId: string,
    update: TelegramUpdateRecord,
    caption: string
  ): Promise<{ ok: true; attachment: ChatAttachmentInput } | { ok: false; notice: string }> {
    if (!update.fileId) return { ok: false, notice: TELEGRAM_DOOR_COPY.mediaFailed };
    if (
      update.mediaKind === 'voice' &&
      update.mediaDuration !== null &&
      update.mediaDuration > CHAT_VOICE_NOTE_MAX_MS / 1_000
    ) {
      return { ok: false, notice: TELEGRAM_DOOR_COPY.voiceTooLong };
    }

    const fetched = await this.deps.bot.downloadFile(update.fileId).catch(() => null);
    if (!fetched || fetched.bytes.byteLength === 0) {
      return { ok: false, notice: TELEGRAM_DOOR_COPY.mediaFailed };
    }
    if (fetched.bytes.byteLength > CHAT_ATTACHMENT_MAX_BYTES) {
      return { ok: false, notice: TELEGRAM_DOOR_COPY.mediaTooLarge };
    }
    if (update.mediaKind === 'voice' && fetched.bytes.byteLength > CHAT_VOICE_NOTE_MAX_BYTES) {
      return { ok: false, notice: TELEGRAM_DOOR_COPY.voiceTooLong };
    }

    const fallbackMime = update.mediaKind === 'voice' ? 'audio/ogg' : 'image/jpeg';
    const mimeType = (update.mediaMime?.trim() || fallbackMime).slice(0, 120);
    const extension = attachmentExtension(mimeType, update.mediaKind ?? 'photo');
    const fileName = update.mediaKind === 'voice' ? `voice.${extension}` : `photo.${extension}`;
    const storagePath = `${conversationId}/${randomUUID()}/file.${extension}`;

    const { error } = await supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .upload(storagePath, fetched.bytes, {
        contentType: mimeType,
        cacheControl: '3600',
        upsert: false,
      });
    if (error) {
      logger.warn('Telegram attachment upload failed', {
        update: update.updateId,
        error: error.message,
      });
      return { ok: false, notice: TELEGRAM_DOOR_COPY.mediaFailed };
    }

    return {
      ok: true,
      attachment: {
        storagePath,
        fileName: caption ? `${fileName}` : fileName,
        mimeType,
        byteSize: fetched.bytes.byteLength,
      },
    };
  }

  /**
   * Turns the runner's settled answer into one outbox row. Called after a turn
   * ends; a turn that did not come from Telegram is ignored.
   */
  async replyForTurn(
    turnId: string,
    result: { ok: boolean; text: string; media?: ChatMedia[] }
  ): Promise<void> {
    const update = await this.deps.repo.findUpdateByTurnId(turnId);
    if (!update || update.answerSentAt) return;

    // A write proposal from this turn becomes an inline card before the answer:
    // the same confirmation row the site draws, with its own confirm/reject tap.
    const conversationId = await this.deps.repo.findTurnConversationId(turnId).catch(() => null);
    if (conversationId) {
      const proposals = await this.deps.repo
        .proposedActionsSince(conversationId, update.receivedAt)
        .catch((error: unknown) => {
          logger.warn('Telegram proposals could not be read', {
            turn: turnId,
            error: String(error),
          });
          return [];
        });
      for (const proposal of proposals) {
        await this.deps.repo.enqueueOutbox(update.chatId, proposal.body, {
          inline_keyboard: [
            [
              {
                text: TELEGRAM_DOOR_COPY.confirmButton,
                callback_data: `a:c:${proposal.actionId}`,
              },
              {
                text: TELEGRAM_DOOR_COPY.rejectButton,
                callback_data: `a:r:${proposal.actionId}`,
              },
            ],
          ],
        });
      }
    }

    const body = result.ok ? result.text.trim() : TELEGRAM_DOOR_COPY.turnFailed;
    const media = result.ok ? outboxMediaFrom(result.media) : [];
    if (media.length > 0) {
      await this.deps.repo.enqueueOutbox(update.chatId, body, undefined, media);
    } else if (body) {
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
      let outcome: { result: 'ok' | 'retry' | 'failed'; messageId?: number } = { result: 'ok' };
      let messageId: number | undefined;
      for (const item of row.media ?? []) {
        const bytes =
          (await this.deps.downloadAttachment?.(item.storagePath).catch(() => null)) ?? null;
        if (!bytes || bytes.byteLength === 0) {
          outcome = { result: 'retry' };
          break;
        }
        const uploaded = await this.deps.bot.sendMedia(row.chatId, {
          bytes,
          fileName: item.fileName ?? `file.${attachmentExtension(item.mimeType, item.kind)}`,
          mimeType: item.mimeType,
          kind: item.kind,
        });
        if (uploaded.result !== 'ok') {
          outcome = uploaded;
          break;
        }
        if (uploaded.messageId !== undefined) messageId = uploaded.messageId;
      }

      if (outcome.result === 'ok' && row.body.trim()) {
        const textOutcome = await this.deps.bot.sendMessage(
          row.chatId,
          row.body,
          row.replyMarkup ? { replyMarkup: row.replyMarkup } : undefined
        );
        outcome = textOutcome;
        if (textOutcome.messageId !== undefined) messageId = textOutcome.messageId;
      }
      if (messageId !== undefined) outcome = { ...outcome, messageId };

      const attempts = row.attempts + 1;
      try {
        if (outcome.result === 'ok') {
          await this.deps.repo.markOutboxSent(row.id, messageId);
          sent += 1;
        } else if (outcome.result === 'failed' || attempts >= MAX_OUTBOX_ATTEMPTS) {
          await this.deps.repo.markOutboxFailed(row.id, attempts);
          logger.warn('Telegram outbox row failed', {
            id: row.id,
            outcome: outcome.result,
            attempts,
          });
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

function attachmentExtension(
  mimeType: string,
  kind: 'voice' | 'photo' | 'image' | 'audio' | 'video' | 'file'
): string {
  const mime = mimeType.trim().toLowerCase().split(';')[0] ?? '';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'audio/ogg' || mime === 'audio/opus') return 'ogg';
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return 'mp3';
  if (mime === 'audio/mp4' || mime === 'audio/x-m4a') return 'm4a';
  if (mime === 'audio/wav' || mime === 'audio/x-wav') return 'wav';
  if (mime === 'video/mp4') return 'mp4';
  if (mime === 'video/webm') return 'webm';
  return kind === 'voice' ? 'ogg' : kind === 'photo' ? 'jpg' : 'bin';
}

/** Maps stored chat media descriptors to the bucket paths the outbox sends. */
export function outboxMediaFrom(media: ChatMedia[] | undefined | null): TelegramOutboxMedia[] {
  if (!media || media.length === 0) return [];
  const out: TelegramOutboxMedia[] = [];
  for (const item of media) {
    try {
      const url = new URL(item.url, 'https://local');
      const storagePath = url.searchParams.get('path');
      if (!storagePath) continue;
      out.push({
        storagePath,
        kind: item.kind,
        mimeType: item.mimeType,
        ...(item.fileName ? { fileName: item.fileName } : {}),
      });
    } catch {
      // A descriptor without a bucket path cannot be uploaded; skip it.
    }
  }
  return out;
}

/** An OAuth consent link from a confirmed connect card, if it is safe to send. */
function consentUrlOf(action: ChatAgentAction): string | null {
  const raw = action.result?.consent_url;
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.href.length > 2000) return null;
    return url.href;
  } catch {
    return null;
  }
}
