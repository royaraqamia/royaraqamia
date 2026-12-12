import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';
import type { ChatAttachmentInput } from '@/shared/contracts/chat';

/** One composer's unsent material as the server holds it. */
export interface ChatDraftRow {
  body: string;
  attachments: ChatAttachmentInput[];
  /**
   * The thread the draft writes to: a `chat:` scope's own, or the hidden one an
   * assistant draft minted (#2420).
   */
  conversation_id: string | null;
  updated_at: string;
}

/**
 * The draft's own data access, on the caller's session: the row is private to
 * its member and RLS is the boundary, exactly as it is for every chat read.
 *
 * The save is one RPC because a draft has two writers — the words' debounce and
 * the file upload — and a plain upsert would let the later one erase the half
 * it did not carry. `null` means "keep what is stored"; an empty value is the
 * caller clearing that half.
 */
export interface ChatDraftRepository {
  get(userId: string, scopeKey: string): Promise<ChatDraftRow | null>;
  save(
    userId: string,
    scopeKey: string,
    conversationId: string | null,
    body: string | null,
    attachments: ChatAttachmentInput[] | null
  ): Promise<ChatDraftRow | null>;
  delete(userId: string, scopeKey: string): Promise<void>;
}

function toRow(row: {
  body: string;
  attachments: unknown;
  conversation_id: string | null;
  updated_at: string;
}): ChatDraftRow {
  return {
    body: row.body,
    attachments: (row.attachments as ChatAttachmentInput[] | null) ?? [],
    conversation_id: row.conversation_id ?? null,
    updated_at: row.updated_at,
  };
}

export function createSupabaseChatDraftRepository(
  supabase: SupabaseClient<Database>
): ChatDraftRepository {
  return {
    async get(userId, scopeKey) {
      const { data, error } = await supabase
        .from('composer_drafts')
        .select('body, attachments, conversation_id, updated_at')
        .eq('user_id', userId)
        .eq('scope_key', scopeKey)
        .maybeSingle();
      if (error) throw repositoryFailure('chat.drafts.get', error);
      return data ? toRow(data) : null;
    },

    async save(_userId, scopeKey, conversationId, body, attachments) {
      const { data, error } = await supabase.rpc('save_chat_draft', {
        p_scope_key: scopeKey,
        p_conversation_id: conversationId,
        p_body: body,
        p_attachments: attachments,
      });
      if (error) throw repositoryFailure('chat.drafts.save', error);

      const row = data?.[0];
      return row ? toRow(row) : null;
    },

    async delete(userId, scopeKey) {
      const { error } = await supabase
        .from('composer_drafts')
        .delete()
        .eq('user_id', userId)
        .eq('scope_key', scopeKey);
      if (error) throw repositoryFailure('chat.drafts.delete', error);
    },
  };
}
