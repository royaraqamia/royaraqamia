import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import {
  readChatUnreadTotals,
  type ChatUnreadTotals,
} from '@/backend/repositories/chat/supabase-chat-unread';

/**
 * The Chats badge the shell's boot read carries (#2393).
 *
 * Its own wiring module rather than `config/chat`: `/api/me` runs on every page
 * load and must not pull the agent, storage and turn-runner graph in for two
 * integers.
 */
export function createChatUnreadReader(supabase: SupabaseClient<Database>): {
  read: () => Promise<ChatUnreadTotals>;
} {
  return { read: () => readChatUnreadTotals(supabase) };
}
