import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type { ChatUnreadTotals } from '@/backend/repositories/chat/chat-repository';
import { repositoryFailure } from '@/backend/shared/repository-error';

export type { ChatUnreadTotals };

/**
 * The Chats badge's one aggregate (#1803, #2393).
 *
 * It has its own module so the shell's boot read (`/api/me`) can carry the
 * number without importing the whole chat service graph — the agent tooling,
 * the storage client and the turn runner have no business in a profile read.
 */
export async function readChatUnreadTotals(
  supabase: SupabaseClient<Database>
): Promise<ChatUnreadTotals> {
  const { data, error } = await supabase.rpc('chat_unread_totals');
  if (error) throw repositoryFailure('chat.chatUnreadTotals', error);
  const row = (data ?? [])[0];
  return {
    messages: Number(row?.messages ?? 0),
    conversations: Number(row?.conversations ?? 0),
  };
}
