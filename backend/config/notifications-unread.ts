import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createSupabaseNotificationRepository } from '@/backend/repositories/notifications/supabase-repository';

/**
 * The bell's unread badge the shell's boot read carries (#2627).
 *
 * Its own wiring module rather than `config/notifications`: `/api/me` runs on
 * every page load and must not pull the push notifier, admin users service and
 * audience fan-out graph in for one bounded count.
 */
export function createNotificationUnreadReader(supabase: SupabaseClient<Database>): {
  read: (userId: string) => Promise<number>;
} {
  return {
    read: (userId) => createSupabaseNotificationRepository(supabase).findUnreadCount(userId),
  };
}
