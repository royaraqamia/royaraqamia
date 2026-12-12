import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';

/** One composer's unsent words as the server holds them. */
export interface ChatDraftRow {
  body: string;
  updated_at: string;
}

/**
 * The draft's own data access, on the caller's session: the row is private to
 * its member and RLS is the boundary, exactly as it is for every chat read.
 */
export interface ChatDraftRepository {
  get(userId: string, scopeKey: string): Promise<ChatDraftRow | null>;
  save(
    userId: string,
    scopeKey: string,
    conversationId: string | null,
    body: string
  ): Promise<ChatDraftRow>;
  delete(userId: string, scopeKey: string): Promise<void>;
}

export function createSupabaseChatDraftRepository(
  supabase: SupabaseClient<Database>
): ChatDraftRepository {
  return {
    async get(userId, scopeKey) {
      const { data, error } = await supabase
        .from('composer_drafts')
        .select('body, updated_at')
        .eq('user_id', userId)
        .eq('scope_key', scopeKey)
        .maybeSingle();
      if (error) throw repositoryFailure('chat.drafts.get', error);
      return data ? { body: data.body, updated_at: data.updated_at } : null;
    },

    async save(userId, scopeKey, conversationId, body) {
      const { data, error } = await supabase
        .from('composer_drafts')
        .upsert(
          {
            user_id: userId,
            scope_key: scopeKey,
            conversation_id: conversationId,
            body,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,scope_key' }
        )
        .select('body, updated_at')
        .single();
      if (error) throw repositoryFailure('chat.drafts.save', error);
      return { body: data.body, updated_at: data.updated_at };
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
