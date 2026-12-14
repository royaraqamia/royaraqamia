import { createDeviceMigrationsRepository } from '@/backend/repositories/device/device-migrations-repository';
import { DeviceMigrationService } from '@/backend/services/device/device-migration-service';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';

/**
 * Wires the device migration's one write (#2514, ADR-0283). The table grants
 * nothing to a client role, so the repository is handed the service-role client
 * — the same shape the perf beacon uses, and for the same reason: the row is
 * infrastructure, not a member's data reachable through RLS.
 */
export function createDeviceMigrationService(
  supabase?: SupabaseClient<Database>
): DeviceMigrationService {
  return new DeviceMigrationService(createDeviceMigrationsRepository(supabase));
}
