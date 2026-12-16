import type { SupabaseClient } from '@supabase/supabase-js';

import { getAdminSupabase } from '@/backend/config/supabase';
import type { Database } from '@/backend/models/database.types';
import type { DeviceMigrationPayload } from '@/shared/contracts/device-migration';

/**
 * The uploaded device data (#2514, ADR-0283).
 *
 * The table has RLS enabled and grants nothing to `anon` or `authenticated`:
 * every read and write here goes through the service-role client, and the
 * identity decision is the service's, not a policy's.
 *
 * `upsert` with `ignoreDuplicates` is the upload's retry rule; `markConsumed`
 * and `markConfirmed` are conditional updates, so two callers cannot turn a
 * first pull into a second one or confirm a row nothing pulled.
 */
export interface DeviceMigrationRow {
  id: string;
  expires_at: string;
}

/** One stored row, with everything the pull and the confirmation decide on. */
export interface StoredDeviceMigration {
  id: string;
  identity: string;
  userId: string | null;
  proven: boolean;
  payload: DeviceMigrationPayload;
  bytes: number;
  expiresAt: string;
  consumedAt: string | null;
  confirmedAt: string | null;
  /** SHA-256 hex of the device's cleanup token; null only on pre-#2571 rows. */
  cleanupTokenHash: string | null;
}

export interface NewDeviceMigrationRow {
  id: string;
  identity: string;
  userId: string | null;
  proven: boolean;
  payload: DeviceMigrationPayload;
  bytes: number;
  retentionDays: number;
  cleanupTokenHash: string;
}

export interface DeviceMigrationsRepository {
  record(input: NewDeviceMigrationRow): Promise<DeviceMigrationRow>;
  findById(id: string): Promise<StoredDeviceMigration | null>;
  /** Sets `consumed_at` on the first pull; a second call is a no-op. */
  markConsumed(id: string): Promise<void>;
  /** Sets `confirmed_at` only on a consumed row; returns whether it landed. */
  markConfirmed(id: string): Promise<boolean>;
}

type Row = Database['public']['Tables']['device_migrations']['Row'];

function stored(row: Row): StoredDeviceMigration {
  return {
    id: row.id,
    identity: row.identity,
    userId: row.user_id,
    proven: row.proven,
    payload: row.payload as unknown as DeviceMigrationPayload,
    bytes: row.bytes,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    confirmedAt: row.confirmed_at,
    cleanupTokenHash: row.cleanup_token_hash,
  };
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
          payload: input.payload as unknown as Row['payload'],
          bytes: input.bytes,
          expires_at: expiresAt.toISOString(),
          cleanup_token_hash: input.cleanupTokenHash,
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

    async findById(id) {
      const { data, error } = await supabase
        .from('device_migrations')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw new Error(`device migration read failed: ${error.message}`);
      return data ? stored(data) : null;
    },

    async markConsumed(id) {
      const { error } = await supabase
        .from('device_migrations')
        .update({ consumed_at: new Date().toISOString() })
        .eq('id', id)
        .is('consumed_at', null);
      if (error) throw new Error(`device migration consume failed: ${error.message}`);
    },

    async markConfirmed(id) {
      const { data, error } = await supabase
        .from('device_migrations')
        .update({ confirmed_at: new Date().toISOString() })
        .eq('id', id)
        .not('consumed_at', 'is', null)
        .select('id');
      if (error) throw new Error(`device migration confirm failed: ${error.message}`);
      return (data?.length ?? 0) > 0;
    },
  };
}
