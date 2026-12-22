import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { guardRepositoryMethods } from '@/backend/shared/repository-error';

/**
 * The block list as a product fact: which of the requested members are blocked
 * with the viewer, in either direction.
 *
 * The raw `blocker_id` / `blocked_id` rows stay behind this seam so a caller
 * cannot accidentally apply only one direction of a block (#2551, ADR-0217).
 */
export interface BlockListRepository {
  /**
   * Which of `ids` are blocked with `viewerId` in either direction, in one
   * read. The viewer and duplicates are dropped from the answer.
   */
  blockedAmong(viewerId: string, ids: string[]): Promise<string[]>;
}

/** One read of `public.blocks`, shared by follows and chat. */
export function createBlockListRepository(supabase: SupabaseClient<Database>): BlockListRepository {
  return guardRepositoryMethods<BlockListRepository>({
    async blockedAmong(viewerId, ids): Promise<string[]> {
      const unique = [...new Set(ids)].filter((id) => id !== viewerId);
      if (unique.length === 0) return [];

      // Both halves are visible to the service role; a policy would only ever
      // show the caller the rows they wrote, which is why the judgement lives
      // here and the SQL rule lives in `private.not_blocked_with`.
      // Restrict the read to the requested ids at the query so a large block
      // list cannot push them past the API's page limit.
      const requestedIds = unique.join(',');
      const { data, error } = await supabase
        .from('blocks')
        .select('blocker_id, blocked_id')
        .or(
          `and(blocker_id.eq.${viewerId},blocked_id.in.(${requestedIds})),` +
            `and(blocked_id.eq.${viewerId},blocker_id.in.(${requestedIds}))`
        );

      if (error) throw error;

      const requested = new Set(unique);
      const blocked = new Set<string>();

      for (const row of data ?? []) {
        if (row.blocker_id === viewerId && requested.has(row.blocked_id)) {
          blocked.add(row.blocked_id);
        } else if (row.blocked_id === viewerId && requested.has(row.blocker_id)) {
          blocked.add(row.blocker_id);
        }
      }

      return [...blocked];
    },
  });
}
