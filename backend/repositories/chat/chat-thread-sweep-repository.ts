import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';

/**
 * The empty-thread sweep's only data access, on the service role: the rows it
 * removes are invisible to every member, so no member's RLS can name them.
 *
 * The predicate, the age filter and the row locks live in the SQL function;
 * this layer passes the cutoff and the page size and returns what was removed.
 * One bounded page per call keeps a backlog from outliving the cron call.
 */
export interface ChatThreadSweepRepository {
  /** Delete up to `limit` empty agent conversations older than `olderThan`. */
  sweepEmpty(olderThan: string, limit: number): Promise<number>;
  /** Delete up to `limit` composer drafts older than `olderThan`. */
  sweepExpiredDrafts(olderThan: string, limit: number): Promise<number>;
}

export function createChatThreadSweepRepository(
  supabase: SupabaseClient<Database>
): ChatThreadSweepRepository {
  return {
    async sweepEmpty(olderThan, limit) {
      const { data, error } = await supabase.rpc('chat_thread_sweep_empty', {
        p_older_than: olderThan,
        p_limit: limit,
      });
      if (error) throw repositoryFailure('chat.threads.sweepEmpty', error);

      const row = (data ?? [])[0] as { deleted: number | null } | undefined;
      return Number(row?.deleted ?? 0);
    },

    async sweepExpiredDrafts(olderThan, limit) {
      const { data, error } = await supabase.rpc('chat_drafts_sweep_expired', {
        p_older_than: olderThan,
        p_limit: limit,
      });
      if (error) throw repositoryFailure('chat.drafts.sweepExpired', error);
      return Number(data ?? 0);
    },
  };
}
