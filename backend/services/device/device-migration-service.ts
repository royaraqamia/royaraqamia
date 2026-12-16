import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type {
  DeviceMigrationsRepository,
  StoredDeviceMigration,
} from '@/backend/repositories/device/device-migrations-repository';
import {
  DEVICE_MIGRATION_MAX_BYTES,
  DEVICE_MIGRATION_RETENTION_DAYS,
  type DeviceMigrationConfirmResult,
  type DeviceMigrationPullResult,
  type DeviceMigrationUpload,
  type DeviceMigrationUploadResult,
} from '@/shared/contracts/device-migration';

/**
 * Records one identity's device data, and hands it back once (#2514, ADR-0283).
 *
 * Three rules live here, and the HTTP layer only maps them:
 *
 * - **The identity is the device's, the proof is the session's.** A `user:<id>`
 *   row is readable only by that session, whether the upload proved it or the
 *   pull does. A guest row has no account to prove: its 128-bit id is the
 *   capability, and the claim at first sign-in is the product stores' rule.
 * - **A pull is repeatable until the confirmation.** The bundle may pull, fail
 *   to restore, and pull again; the records restore by key, so a second attempt
 *   is the same rows. The first pull records `consumed_at`, which is what the
 *   old origin's page waits for before deleting its copy.
 * - **The confirmation is the only thing that ends the copy.** After it the row
 *   is unreadable, the old page deletes, and the sweep drops the row.
 */

/** The id names no row (a wrong id, or a prune that already ran). */
export class DeviceMigrationNotFoundError extends Error {
  constructor() {
    super('device migration not found');
    this.name = 'DeviceMigrationNotFoundError';
  }
}

/** The thirty-day window passed; nothing was pulled in time. */
export class DeviceMigrationExpiredError extends Error {
  constructor() {
    super('device migration expired');
    this.name = 'DeviceMigrationExpiredError';
  }
}

/** The bundle confirmed it; the copy is finished and unreadable. */
export class DeviceMigrationConfirmedError extends Error {
  constructor() {
    super('device migration already confirmed');
    this.name = 'DeviceMigrationConfirmedError';
  }
}

/** A `user:` row reached without the session that owns it. */
export class DeviceMigrationUnprovenError extends Error {
  constructor() {
    super('device migration identity is not proven');
    this.name = 'DeviceMigrationUnprovenError';
  }
}

/** A confirmation without the device's cleanup token, for any identity. */
export class DeviceMigrationCleanupUnprovenError extends DeviceMigrationUnprovenError {
  constructor() {
    super();
    this.name = 'DeviceMigrationCleanupUnprovenError';
    this.message = 'device migration cleanup proof is not proven';
  }
}

/** The hash kept on the row: the raw cleanup token never leaves the device. */
function hashCleanupToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function issueCleanupToken(): string {
  return randomBytes(32).toString('base64url');
}

function cleanupTokenMatches(token: string | null | undefined, storedHash: string | null): boolean {
  if (typeof token !== 'string' || token.length === 0 || !storedHash) return false;
  const actual = Buffer.from(hashCleanupToken(token), 'utf8');
  const expected = Buffer.from(storedHash, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export class DeviceMigrationService {
  constructor(private readonly migrations: DeviceMigrationsRepository) {}

  async record(input: {
    payload: DeviceMigrationUpload;
    proven: boolean;
    userId: string | null;
    cleanupToken?: string;
  }): Promise<DeviceMigrationUploadResult> {
    const bytes = new TextEncoder().encode(JSON.stringify(input.payload)).length;
    if (bytes > DEVICE_MIGRATION_MAX_BYTES) {
      throw new Error(`device migration is ${bytes} bytes, over the ceiling`);
    }

    const cleanupToken =
      typeof input.cleanupToken === 'string' && input.cleanupToken.length > 0
        ? input.cleanupToken
        : issueCleanupToken();

    const row = await this.migrations.record({
      id: input.payload.migrationId,
      identity: input.payload.identity,
      userId: input.proven ? input.userId : null,
      proven: input.proven,
      payload: input.payload,
      bytes,
      retentionDays: DEVICE_MIGRATION_RETENTION_DAYS,
      cleanupTokenHash: hashCleanupToken(cleanupToken),
    });

    return {
      success: true,
      migrationId: row.id,
      expiresAt: row.expires_at,
      cleanupToken,
    };
  }

  /** The copy for one id, if the caller may read it; marks the first pull. */
  async pull(input: {
    migrationId: string;
    userId: string | null;
  }): Promise<DeviceMigrationPullResult> {
    const row = await this.load(input.migrationId, input.userId);
    if (row.confirmedAt) throw new DeviceMigrationConfirmedError();

    await this.migrations.markConsumed(row.id);

    return {
      success: true,
      migrationId: row.id,
      identity: row.identity,
      expiresAt: row.expiresAt,
      payload: row.payload,
    };
  }

  /**
   * Says whether the bundle pulled, and records the confirmation when it did.
   * The page calls this before deleting anything; a confirmed row answers the
   * same way on a retry, so a page that reloads after deleting is not an error.
   */
  async confirm(input: {
    migrationId: string;
    userId: string | null;
    cleanupToken: string;
  }): Promise<DeviceMigrationConfirmResult> {
    const row = await this.load(input.migrationId, input.userId);
    if (!cleanupTokenMatches(input.cleanupToken, row.cleanupTokenHash)) {
      throw new DeviceMigrationCleanupUnprovenError();
    }
    const consumed = row.consumedAt !== null || row.confirmedAt !== null;
    if (consumed && !row.confirmedAt) await this.migrations.markConfirmed(row.id);

    return { success: true, consumed, identity: row.identity };
  }

  /** The row, if it exists, has not expired, and the caller owns its identity. */
  private async load(migrationId: string, userId: string | null): Promise<StoredDeviceMigration> {
    const row = await this.migrations.findById(migrationId);
    if (!row) throw new DeviceMigrationNotFoundError();
    if (new Date(row.expiresAt).getTime() <= Date.now()) throw new DeviceMigrationExpiredError();

    if (row.identity !== 'guest') {
      const owner = row.identity.slice('user:'.length);
      if (userId === null || userId !== owner) throw new DeviceMigrationUnprovenError();
    }

    return row;
  }
}
