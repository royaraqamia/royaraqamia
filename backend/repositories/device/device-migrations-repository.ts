import { getAdminSupabase } from '@/backend/config/supabase';
import type { Database } from '@/backend/models/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeviceMigrationPayload } from '@/shared/contracts/device-migration';

/**
 * The uploaded device data (#2514, ADR-0283).
 *
 * The table has RLS enabled and grants nothing to `anon` or `authenticated`:
 * the row is written and read by the server's service-role client only, and the
 * page never selects from it. A pull in phase 10 reads through the same client
 * and decides the identity itself.
 *
 * `ignoreDuplicates` is the retry rule: the migration id is client-generated and
 * kept on the device, so a second attempt at the same migration keeps the first
 * row's `expires_at` instead of resetting the clock or duplicating the payload.
 */
export interface DeviceMigrationRow {
  id: string;
  expires_at: string;
}

export interface NewDeviceMigrationRow {
  id: string;
  identity: string;
  userId: string | null;
  proven: boolean;
  payload: DeviceMigrationPayload;
  bytes: number;
  retentionDays: number;
}

export interface DeviceMigrationsRepository {
  record(input: NewDeviceMigrationRow): Promise<DeviceMigrationRow>;
}

export function createDeviceMigrationsRepository(
  supabase: SupabaseClient<Database> = getAdminSupabase()
): DeviceMigrationsRepository {
  return {
    async record(input) {
      const expiresAt = new Date(Date.now() + input.retentionDays * 24 * 60 * 60 * 1000);

      const { error } = await supabase.from('device_migrations').upsert(
        {
          id: input.id,
          identity: input.identity,
          user_id: input.userId,
          proven: input.proven,
          payload:
            input.payload as unknown as Database['public']['Tables']['device_migrations']['Row']['payload'],
          bytes: input.bytes,
          expires_at: expiresAt.toISOString(),
        },
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (error) throw new Error(`device migration insert failed: ${error.message}`);

      const { data, error: readError } = await supabase
        .from('device_migrations')
        .select('id, expires_at')
        .eq('id', input.id)
        .single();
      if (readError || !data) {
        throw new Error(`device migration read failed: ${readError?.message ?? 'missing row'}`);
      }

      return { id: data.id, expires_at: data.expires_at };
    },
  };
}
