import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type {
  DeviceMigrationsRepository,
  StoredDeviceMigration,
} from '@/backend/repositories/device/device-migrations-repository';
import {
  DeviceMigrationCleanupUnprovenError,
  DeviceMigrationConfirmedError,
  DeviceMigrationExpiredError,
  DeviceMigrationNotFoundError,
  DeviceMigrationService,
  DeviceMigrationUnprovenError,
} from '@/backend/services/device/device-migration-service';
import type { DeviceMigrationPayload } from '@/shared/contracts/device-migration';

/**
 * #2514: the pull and the confirmation are the half the bundle will call, so
 * the rules are tested here rather than discovered on a phone. The three that
 * matter: a user row is readable only by its own session, a guest row is the id
 * alone, and only a pull can let the old page delete.
 */

const MIGRATION_ID = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';
const USER_ID = '11111111-2222-4333-8444-555555555555';
const CLEANUP_TOKEN = 'cleanup-token-for-device-tests';
const CLEANUP_HASH = createHash('sha256').update(CLEANUP_TOKEN, 'utf8').digest('hex');

function payload(identity: string): DeviceMigrationPayload {
  return {
    version: 1,
    migrationId: MIGRATION_ID,
    identity,
    databases: [
      {
        name: `${identity === 'guest' ? 'habitflow__guest' : `habitflow__${identity}`}`,
        stores: [{ name: 'outbox', records: [{ seq: 1 }] }],
      },
    ],
  };
}

function row(overrides: Partial<StoredDeviceMigration> = {}): StoredDeviceMigration {
  return {
    id: MIGRATION_ID,
    identity: 'guest',
    userId: null,
    proven: false,
    payload: payload('guest'),
    bytes: 120,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    consumedAt: null,
    confirmedAt: null,
    cleanupTokenHash: CLEANUP_HASH,
    ...overrides,
  };
}

function repository(stored: StoredDeviceMigration | null) {
  return {
    record: vi.fn(),
    findById: vi.fn().mockResolvedValue(stored),
    markConsumed: vi.fn().mockResolvedValue(undefined),
    markConfirmed: vi.fn().mockResolvedValue(true),
  } satisfies DeviceMigrationsRepository;
}

describe('DeviceMigrationService pull', () => {
  it('hands a guest copy to the id alone and marks the first pull', async () => {
    const repo = repository(row());
    const service = new DeviceMigrationService(repo);

    const result = await service.pull({ migrationId: MIGRATION_ID, userId: null });

    expect(result.identity).toBe('guest');
    expect(result.payload.databases).toHaveLength(1);
    expect(repo.markConsumed).toHaveBeenCalledWith(MIGRATION_ID);
  });

  it('refuses a user copy until the session proves the identity', async () => {
    const identity = `user:${USER_ID}`;
    const service = new DeviceMigrationService(repository(row({ identity })));

    await expect(service.pull({ migrationId: MIGRATION_ID, userId: null })).rejects.toBeInstanceOf(
      DeviceMigrationUnprovenError
    );
    await expect(
      service.pull({ migrationId: MIGRATION_ID, userId: '99999999-8888-4777-8666-555555555555' })
    ).rejects.toBeInstanceOf(DeviceMigrationUnprovenError);
  });

  it('hands a user copy to the session that owns it, proven or not', async () => {
    const identity = `user:${USER_ID}`;
    const repo = repository(row({ identity, proven: false }));
    const service = new DeviceMigrationService(repo);

    const result = await service.pull({ migrationId: MIGRATION_ID, userId: USER_ID });

    expect(result.identity).toBe(identity);
    expect(repo.markConsumed).toHaveBeenCalled();
  });

  it('can be repeated until the confirmation, so an interrupted restore retries', async () => {
    const repo = repository(row({ consumedAt: new Date().toISOString() }));
    const service = new DeviceMigrationService(repo);

    const second = await service.pull({ migrationId: MIGRATION_ID, userId: null });

    expect(second.success).toBe(true);
    expect(repo.markConsumed).toHaveBeenCalled();
  });

  it('refuses an expired or finished copy, and an id that names nothing', async () => {
    const expired = new DeviceMigrationService(
      repository(row({ expiresAt: new Date(Date.now() - 1000).toISOString() }))
    );
    await expect(expired.pull({ migrationId: MIGRATION_ID, userId: null })).rejects.toBeInstanceOf(
      DeviceMigrationExpiredError
    );

    const finished = new DeviceMigrationService(
      repository(
        row({ consumedAt: new Date().toISOString(), confirmedAt: new Date().toISOString() })
      )
    );
    await expect(finished.pull({ migrationId: MIGRATION_ID, userId: null })).rejects.toBeInstanceOf(
      DeviceMigrationConfirmedError
    );

    const missing = new DeviceMigrationService(repository(null));
    await expect(missing.pull({ migrationId: MIGRATION_ID, userId: null })).rejects.toBeInstanceOf(
      DeviceMigrationNotFoundError
    );
  });
});

describe('DeviceMigrationService confirm', () => {
  it('answers "not consumed" without confirming, so the page deletes nothing', async () => {
    const repo = repository(row());
    const service = new DeviceMigrationService(repo);

    const result = await service.confirm({
      migrationId: MIGRATION_ID,
      userId: null,
      cleanupToken: CLEANUP_TOKEN,
    });

    expect(result).toEqual({ success: true, consumed: false, identity: 'guest' });
    expect(repo.markConfirmed).not.toHaveBeenCalled();
  });

  it('confirms a consumed copy and answers with the identity to delete', async () => {
    const repo = repository(row({ consumedAt: new Date().toISOString() }));
    const service = new DeviceMigrationService(repo);

    const result = await service.confirm({
      migrationId: MIGRATION_ID,
      userId: null,
      cleanupToken: CLEANUP_TOKEN,
    });

    expect(result).toEqual({ success: true, consumed: true, identity: 'guest' });
    expect(repo.markConfirmed).toHaveBeenCalledWith(MIGRATION_ID);
  });

  it('refuses a guest confirmation without the device cleanup proof, with or without a session', async () => {
    const repo = repository(row({ consumedAt: new Date().toISOString() }));
    const service = new DeviceMigrationService(repo);

    await expect(
      service.confirm({ migrationId: MIGRATION_ID, userId: null, cleanupToken: 'wrong-token' })
    ).rejects.toBeInstanceOf(DeviceMigrationCleanupUnprovenError);
    await expect(
      service.confirm({ migrationId: MIGRATION_ID, userId: USER_ID, cleanupToken: '' })
    ).rejects.toBeInstanceOf(DeviceMigrationCleanupUnprovenError);
    await expect(
      service.confirm({
        migrationId: MIGRATION_ID,
        userId: null,
        cleanupToken: CLEANUP_TOKEN,
      })
    ).resolves.toMatchObject({ consumed: true });
    expect(repo.markConfirmed).toHaveBeenCalledTimes(1);
  });

  it('refuses a pre-proof row with no stored hash instead of treating it as ownerless', async () => {
    const repo = repository(row({ consumedAt: new Date().toISOString(), cleanupTokenHash: null }));
    const service = new DeviceMigrationService(repo);

    await expect(
      service.confirm({
        migrationId: MIGRATION_ID,
        userId: null,
        cleanupToken: CLEANUP_TOKEN,
      })
    ).rejects.toBeInstanceOf(DeviceMigrationCleanupUnprovenError);
    expect(repo.markConfirmed).not.toHaveBeenCalled();
  });

  it('is idempotent after a confirmation, and keeps the ownership check', async () => {
    const identity = `user:${USER_ID}`;
    const repo = repository(
      row({
        identity,
        consumedAt: new Date().toISOString(),
        confirmedAt: new Date().toISOString(),
      })
    );
    const service = new DeviceMigrationService(repo);

    const result = await service.confirm({
      migrationId: MIGRATION_ID,
      userId: USER_ID,
      cleanupToken: CLEANUP_TOKEN,
    });
    expect(result.consumed).toBe(true);
    expect(repo.markConfirmed).not.toHaveBeenCalled();

    await expect(
      service.confirm({
        migrationId: MIGRATION_ID,
        userId: '99999999-8888-4777-8666-555555555555',
        cleanupToken: CLEANUP_TOKEN,
      })
    ).rejects.toBeInstanceOf(DeviceMigrationUnprovenError);
  });

  it('requires the cleanup proof on a user row even with the owning session', async () => {
    const identity = `user:${USER_ID}`;
    const repo = repository(row({ identity, consumedAt: new Date().toISOString() }));
    const service = new DeviceMigrationService(repo);

    await expect(
      service.confirm({
        migrationId: MIGRATION_ID,
        userId: USER_ID,
        cleanupToken: 'wrong-token',
      })
    ).rejects.toBeInstanceOf(DeviceMigrationCleanupUnprovenError);
    expect(repo.markConfirmed).not.toHaveBeenCalled();
  });
});

describe('DeviceMigrationService record cleanup token', () => {
  it('returns the device cleanup token once and stores only its hash', async () => {
    const recorded = vi.fn().mockResolvedValue({
      id: MIGRATION_ID,
      expires_at: '2027-01-13T00:00:00.000Z',
    });
    const repo = repository(null);
    repo.record = recorded;
    const service = new DeviceMigrationService(repo);

    const result = await service.record({
      payload: payload('guest'),
      proven: false,
      userId: null,
      cleanupToken: CLEANUP_TOKEN,
    });

    expect(result.cleanupToken).toBe(CLEANUP_TOKEN);
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ cleanupTokenHash: CLEANUP_HASH })
    );
    expect(JSON.stringify(recorded.mock.calls[0]?.[0])).not.toContain(CLEANUP_TOKEN);
  });

  it('issues a random cleanup token when the client sends none', async () => {
    const recorded = vi.fn().mockResolvedValue({
      id: MIGRATION_ID,
      expires_at: '2027-01-13T00:00:00.000Z',
    });
    const repo = repository(null);
    repo.record = recorded;
    const service = new DeviceMigrationService(repo);

    const first = await service.record({ payload: payload('guest'), proven: false, userId: null });
    const second = await service.record({ payload: payload('guest'), proven: false, userId: null });

    expect(first.cleanupToken).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(second.cleanupToken).not.toBe(first.cleanupToken);
  });
});
