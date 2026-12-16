import { beforeEach, describe, expect, it } from 'vitest';

import { GUEST_IDENTITY } from '@/frontend/shared/local-store/identity';
import {
  createCleanupToken,
  ensureMigrationRecord,
  findMigrationRecord,
  saveMigrationRecord,
} from '@/frontend/shared/local-store/migration-records';

const MIGRATION_ID = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';

describe('device migration local records', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('stores the cleanup token beside the migration id and finds it by id', () => {
    const record = ensureMigrationRecord(GUEST_IDENTITY);

    expect(record.migrationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(record.cleanupToken.length).toBeGreaterThan(16);
    expect(window.localStorage.getItem('royaraqamia:device-migration:guest')).toContain(
      record.cleanupToken
    );
    expect(findMigrationRecord(record.migrationId.toUpperCase())).toEqual(record);
  });

  it('keeps the same id and token on a retry', () => {
    const first = ensureMigrationRecord(GUEST_IDENTITY);
    const second = ensureMigrationRecord(GUEST_IDENTITY);

    expect(second).toEqual(first);
  });

  it('upgrades a legacy bare-id record with a token without losing the id', () => {
    window.localStorage.setItem('royaraqamia:device-migration:guest', MIGRATION_ID);

    const record = ensureMigrationRecord(GUEST_IDENTITY);

    expect(record.migrationId).toBe(MIGRATION_ID);
    expect(record.cleanupToken.length).toBeGreaterThan(16);
  });

  it('saves the server-issued token and never matches an unknown id', () => {
    saveMigrationRecord(GUEST_IDENTITY, MIGRATION_ID, 'server-token');

    expect(findMigrationRecord(MIGRATION_ID)).toMatchObject({
      identity: GUEST_IDENTITY,
      migrationId: MIGRATION_ID,
      cleanupToken: 'server-token',
    });
    expect(findMigrationRecord('44444444-5555-4666-8777-888888888888')).toBeNull();
  });

  it('generates distinct tokens', () => {
    expect(createCleanupToken()).not.toBe(createCleanupToken());
  });
});
