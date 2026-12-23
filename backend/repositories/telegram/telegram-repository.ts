import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';

type LinkRow = Database['public']['Tables']['telegram_links']['Row'];
type CodeRow = Database['public']['Tables']['telegram_link_codes']['Row'];
type UpdateRow = Database['public']['Tables']['telegram_updates']['Row'];
type OutboxRow = Database['public']['Tables']['telegram_outbox']['Row'];

export interface TelegramLinkRecord {
  userId: string;
  telegramUserId: number;
  chatId: number;
  username: string | null;
  deliverReminders: boolean;
  linkedAt: string;
}

export interface TelegramUpdateRecord {
  updateId: number;
  chatId: number;
  telegramUserId: number;
  username: string | null;
  messageId: number | null;
  body: string;
  turnId: string | null;
}

export interface TelegramOutboxRecord {
  id: number;
  chatId: number;
  body: string;
  attempts: number;
}

export type RedeemResult =
  { ok: true; userId: string } | { ok: false; reason: 'invalid' | 'conflict' };

function toLink(row: LinkRow): TelegramLinkRecord {
  return {
    userId: row.user_id,
    telegramUserId: Number(row.telegram_user_id),
    chatId: Number(row.chat_id),
    username: row.username,
    deliverReminders: row.deliver_reminders,
    linkedAt: row.linked_at,
  };
}

function toUpdate(row: UpdateRow): TelegramUpdateRecord {
  return {
    updateId: Number(row.update_id),
    chatId: Number(row.chat_id),
    telegramUserId: Number(row.telegram_user_id),
    username: row.username,
    messageId: row.message_id === null ? null : Number(row.message_id),
    body: row.body,
    turnId: row.turn_id,
  };
}

/**
 * The member Telegram door's storage (ADR 0301). Every method runs on the
 * service-role client: the tables have no policy, and the member reaches only
 * their own link through the account route.
 */
export interface TelegramRepository {
  findLinkByUser(userId: string): Promise<TelegramLinkRecord | null>;
  findLinkByChat(chatId: number): Promise<TelegramLinkRecord | null>;
  findLinkByTelegramUser(telegramUserId: number): Promise<TelegramLinkRecord | null>;
  /** The newest unexpired unused code for the member, as its expiry time. */
  pendingCodeExpiry(userId: string, nowIso: string): Promise<string | null>;
  /** Replaces any earlier unused code so only the newest deep link works. */
  replaceCode(userId: string, codeHash: string, expiresAt: string): Promise<void>;
  redeemCode(input: {
    codeHash: string;
    telegramUserId: number;
    chatId: number;
    username: string | null;
    nowIso: string;
  }): Promise<RedeemResult>;
  deleteLink(userId: string): Promise<void>;
  claimUpdate(): Promise<TelegramUpdateRecord | null>;
  setUpdateTurn(updateId: number, turnId: string): Promise<void>;
  markUpdateProcessed(updateId: number): Promise<void>;
  enqueueOutbox(chatId: number, body: string): Promise<void>;
  claimOutbox(limit: number): Promise<TelegramOutboxRecord[]>;
  markOutboxSent(id: number): Promise<void>;
  markOutboxRetry(id: number, attempts: number, nextAttemptAt: string): Promise<void>;
  markOutboxFailed(id: number, attempts: number): Promise<void>;
  findUpdateByTurnId(
    turnId: string
  ): Promise<{ updateId: number; chatId: number; answerSentAt: string | null } | null>;
  markAnswerSent(updateId: number): Promise<void>;
  wakeDoor(): Promise<void>;
}

export function createSupabaseTelegramRepository(
  supabase: SupabaseClient<Database>
): TelegramRepository {
  return {
    async findLinkByUser(userId) {
      const { data, error } = await supabase
        .from('telegram_links')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw repositoryFailure('telegram.findLinkByUser', error);
      return data ? toLink(data) : null;
    },

    async findLinkByChat(chatId) {
      const { data, error } = await supabase
        .from('telegram_links')
        .select('*')
        .eq('chat_id', chatId)
        .maybeSingle();
      if (error) throw repositoryFailure('telegram.findLinkByChat', error);
      return data ? toLink(data) : null;
    },

    async findLinkByTelegramUser(telegramUserId) {
      const { data, error } = await supabase
        .from('telegram_links')
        .select('*')
        .eq('telegram_user_id', telegramUserId)
        .maybeSingle();
      if (error) throw repositoryFailure('telegram.findLinkByTelegramUser', error);
      return data ? toLink(data) : null;
    },

    async pendingCodeExpiry(userId, nowIso) {
      const { data, error } = await supabase
        .from('telegram_link_codes')
        .select('expires_at')
        .eq('user_id', userId)
        .is('consumed_at', null)
        .gt('expires_at', nowIso)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw repositoryFailure('telegram.pendingCodeExpiry', error);
      return data?.expires_at ?? null;
    },

    async replaceCode(userId, codeHash, expiresAt) {
      const { error: clearError } = await supabase
        .from('telegram_link_codes')
        .delete()
        .eq('user_id', userId)
        .is('consumed_at', null);
      if (clearError) throw repositoryFailure('telegram.replaceCode.clear', clearError);

      const { error } = await supabase.from('telegram_link_codes').insert({
        user_id: userId,
        code_hash: codeHash,
        expires_at: expiresAt,
      });
      if (error) throw repositoryFailure('telegram.replaceCode', error);
    },

    async redeemCode({ codeHash, telegramUserId, chatId, username, nowIso }) {
      const { data: code, error: codeError } = await supabase
        .from('telegram_link_codes')
        .select('*')
        .eq('code_hash', codeHash)
        .is('consumed_at', null)
        .gt('expires_at', nowIso)
        .maybeSingle();
      if (codeError) throw repositoryFailure('telegram.redeemCode.find', codeError);

      const row = code as CodeRow | null;
      if (!row) return { ok: false, reason: 'invalid' };

      const { data: byUser, error: userError } = await supabase
        .from('telegram_links')
        .select('*')
        .eq('telegram_user_id', telegramUserId)
        .maybeSingle();
      if (userError) throw repositoryFailure('telegram.redeemCode.byUser', userError);

      const { data: byChat, error: chatError } = await supabase
        .from('telegram_links')
        .select('*')
        .eq('chat_id', chatId)
        .maybeSingle();
      if (chatError) throw repositoryFailure('telegram.redeemCode.byChat', chatError);

      const existing = [byUser, byChat].filter((link): link is LinkRow => Boolean(link));
      if (existing.some((link) => link.user_id !== row.user_id)) {
        return { ok: false, reason: 'conflict' };
      }

      const { error: deleteError } = await supabase
        .from('telegram_links')
        .delete()
        .eq('user_id', row.user_id);
      if (deleteError) throw repositoryFailure('telegram.redeemCode.replace', deleteError);

      const { error: insertError } = await supabase.from('telegram_links').insert({
        user_id: row.user_id,
        telegram_user_id: telegramUserId,
        chat_id: chatId,
        username,
      });
      if (insertError) {
        if (insertError.code === '23505') return { ok: false, reason: 'conflict' };
        throw repositoryFailure('telegram.redeemCode.insert', insertError);
      }

      const { error: consumeError } = await supabase
        .from('telegram_link_codes')
        .update({ consumed_at: nowIso })
        .eq('user_id', row.user_id)
        .is('consumed_at', null);
      if (consumeError) throw repositoryFailure('telegram.redeemCode.consume', consumeError);

      return { ok: true, userId: row.user_id };
    },

    async deleteLink(userId) {
      const { error: linkError } = await supabase
        .from('telegram_links')
        .delete()
        .eq('user_id', userId);
      if (linkError) throw repositoryFailure('telegram.deleteLink', linkError);

      const { error: codeError } = await supabase
        .from('telegram_link_codes')
        .delete()
        .eq('user_id', userId)
        .is('consumed_at', null);
      if (codeError) throw repositoryFailure('telegram.deleteLink.codes', codeError);
    },

    async claimUpdate() {
      const { data, error } = await supabase.rpc('claim_telegram_update');
      if (error) throw repositoryFailure('telegram.claimUpdate', error);
      const row = (Array.isArray(data) ? data[0] : null) as UpdateRow | null;
      return row ? toUpdate(row) : null;
    },

    async setUpdateTurn(updateId, turnId) {
      const { error } = await supabase
        .from('telegram_updates')
        .update({ turn_id: turnId })
        .eq('update_id', updateId);
      if (error) throw repositoryFailure('telegram.setUpdateTurn', error);
    },

    async markUpdateProcessed(updateId) {
      const { error } = await supabase
        .from('telegram_updates')
        .update({ processed_at: new Date().toISOString() })
        .eq('update_id', updateId);
      if (error) throw repositoryFailure('telegram.markUpdateProcessed', error);
    },

    async enqueueOutbox(chatId, body) {
      const { error } = await supabase.from('telegram_outbox').insert({
        chat_id: chatId,
        body,
      });
      if (error) throw repositoryFailure('telegram.enqueueOutbox', error);
    },

    async claimOutbox(limit) {
      const { data, error } = await supabase.rpc('claim_telegram_outbox', { p_limit: limit });
      if (error) throw repositoryFailure('telegram.claimOutbox', error);
      const rows = (Array.isArray(data) ? data : []) as OutboxRow[];
      return rows.map((row) => ({
        id: Number(row.id),
        chatId: Number(row.chat_id),
        body: row.body,
        attempts: row.attempts,
      }));
    },

    async markOutboxSent(id) {
      const { error } = await supabase
        .from('telegram_outbox')
        .update({ status: 'sent', sent_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw repositoryFailure('telegram.markOutboxSent', error);
    },

    async markOutboxRetry(id, attempts, nextAttemptAt) {
      const { error } = await supabase
        .from('telegram_outbox')
        .update({ attempts, next_attempt_at: nextAttemptAt })
        .eq('id', id);
      if (error) throw repositoryFailure('telegram.markOutboxRetry', error);
    },

    async markOutboxFailed(id, attempts) {
      const { error } = await supabase
        .from('telegram_outbox')
        .update({ status: 'failed', attempts })
        .eq('id', id);
      if (error) throw repositoryFailure('telegram.markOutboxFailed', error);
    },

    async findUpdateByTurnId(turnId) {
      const { data, error } = await supabase
        .from('telegram_updates')
        .select('update_id, chat_id, answer_sent_at')
        .eq('turn_id', turnId)
        .maybeSingle();
      if (error) throw repositoryFailure('telegram.findUpdateByTurnId', error);
      return data
        ? {
            updateId: Number(data.update_id),
            chatId: Number(data.chat_id),
            answerSentAt: data.answer_sent_at,
          }
        : null;
    },

    async markAnswerSent(updateId) {
      const { error } = await supabase
        .from('telegram_updates')
        .update({ answer_sent_at: new Date().toISOString() })
        .eq('update_id', updateId);
      if (error) throw repositoryFailure('telegram.markAnswerSent', error);
    },

    async wakeDoor() {
      const { error } = await supabase.rpc('wake_telegram_door');
      if (error) throw repositoryFailure('telegram.wakeDoor', error);
    },
  };
}
