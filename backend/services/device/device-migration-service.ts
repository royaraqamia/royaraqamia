import type { DeviceMigrationsRepository } from '@/backend/repositories/device/device-migrations-repository';
import {
  DEVICE_MIGRATION_MAX_BYTES,
  DEVICE_MIGRATION_RETENTION_DAYS,
  type DeviceMigrationUpload,
  type DeviceMigrationUploadResult,
} from '@/shared/contracts/device-migration';

/**
 * Records one identity's device data (#2514, ADR-0283).
 *
 * The controller has already parsed the envelope and decided whether the
 * session proves the identity; this layer owns the two facts the row carries —
 * its serialised size and its retention — and the one rule the endpoint needs:
 * a payload over the ceiling is refused rather than stored. The page measures
 * the same number before it posts, so this is the server's own check, not a
 * duplicated message.
 */
export class DeviceMigrationService {
  constructor(private readonly migrations: DeviceMigrationsRepository) {}

  async record(input: {
    payload: DeviceMigrationUpload;
    proven: boolean;
    userId: string | null;
  }): Promise<DeviceMigrationUploadResult> {
    const bytes = new TextEncoder().encode(JSON.stringify(input.payload)).length;
    if (bytes > DEVICE_MIGRATION_MAX_BYTES) {
      throw new Error(`device migration is ${bytes} bytes, over the ceiling`);
    }

    const row = await this.migrations.record({
      id: input.payload.migrationId,
      identity: input.payload.identity,
      userId: input.proven ? input.userId : null,
      proven: input.proven,
      payload: input.payload,
      bytes,
      retentionDays: DEVICE_MIGRATION_RETENTION_DAYS,
    });

    return { success: true, migrationId: row.id, expiresAt: row.expires_at };
  }
}
