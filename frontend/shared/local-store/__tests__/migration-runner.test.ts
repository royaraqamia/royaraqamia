import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  GUEST_IDENTITY,
  localStoreName,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import {
  parseDeviceMigrationEntries,
  readDeviceMigrationStatus,
  type DeviceMigrationEntry,
} from '@/frontend/shared/local-store/migration-bridge';
import {
  runDeviceMigration,
  type DeviceMigrationRequest,
} from '@/frontend/shared/local-store/migration-runner';
import type {
  DeviceMigrationConfirmResult,
  DeviceMigrationPayload,
  DeviceMigrationPullResult,
} from '@/shared/contracts/device-migration';

/**
 * #2514: the bundle pulls, restores and confirms one identity's copy. The
 * refusal and retry rules are the ones that protect the old origin's copy: an
 * unproven member row or a failed restore must not be confirmed, and an already
 * finished row is cleanup-only.
 */

const MIGRATION_ID = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';
const OTHER_ID = '44444444-5555-4666-8777-888888888888';
const USER_ID = '11111111-2222-4333-8444-555555555555';
const CLEANUP_TOKEN = 'cleanup-token-for-runner-tests';

function guestEntry(overrides: Partial<DeviceMigrationEntry> = {}): DeviceMigrationEntry {
  return {
    migrationId: MIGRATION_ID,
    identity: GUEST_IDENTITY,
    records: 1,
    bytes: 100,
    cleanupToken: CLEANUP_TOKEN,
    ...overrides,
  };
}

function payload(identity: DeviceMigrationEntry['identity']): DeviceMigrationPayload {
  return {
    version: 1,
    migrationId: MIGRATION_ID,
    identity,
    databases: [
      {
        name: localStoreName('notes', identity),
        stores: [
          {
            name: 'notes',
            records: [
              {
                id: 'n1',
                clientId: 'n1',
                body: 'ملاحظة',
                createdAt: '2026-12-14T00:00:00.000Z',
                updatedAt: '2026-12-14T00:00:00.000Z',
                deletedAt: null,
              },
            ],
          },
        ],
      },
    ],
  };
}

function requestFor(
  overrides: {
    pull?: () => Promise<DeviceMigrationPullResult>;
    confirm?: () => Promise<DeviceMigrationConfirmResult>;
  } = {}
): { request: DeviceMigrationRequest; calls: string[] } {
  const calls: string[] = [];
  const request: DeviceMigrationRequest = async <T>(path: string, options: { body: string }) => {
    calls.push(`${path}:${options.body}`);
    if (path.endsWith('/pull')) {
      return (
        overrides.pull
          ? await overrides.pull()
          : {
              success: true,
              migrationId: MIGRATION_ID,
              identity: 'guest',
              expiresAt: '2027-01-13T00:00:00.000Z',
              payload: payload('guest'),
            }
      ) as T;
    }
    return (
      overrides.confirm
        ? await overrides.confirm()
        : { success: true, consumed: true, identity: 'guest' }
    ) as T;
  };
  return { request, calls };
}

describe('runDeviceMigration', () => {
  it('pulls, restores and confirms a guest copy', async () => {
    const factory = new IDBFactory();
    const { request, calls } = requestFor();

    const result = await runDeviceMigration({
      entries: [guestEntry()],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([MIGRATION_ID]);
    expect(result.restored).toEqual({ databases: 1, stores: 1, records: 1 });
    expect(result.outcomes[0]).toMatchObject({
      status: 'restored',
      records: 1,
      databases: 1,
      error: null,
    });
    expect(calls.map((call) => call.split(':')[0])).toEqual([
      '/api/device/migration/pull',
      '/api/device/migration/confirm',
    ]);
    const confirmCall = calls.find((call) => call.startsWith('/api/device/migration/confirm:'));
    expect(JSON.parse(confirmCall?.slice(confirmCall.indexOf(':') + 1) ?? '{}')).toMatchObject({
      migrationId: MIGRATION_ID,
      cleanupToken: CLEANUP_TOKEN,
    });

    const names = (await factory.databases()).map((row) => row.name);
    expect(names).toContain(localStoreName('notes', GUEST_IDENTITY));
  });

  it('leaves an unproven member copy alone until a sign-in proves it', async () => {
    const factory = new IDBFactory();
    const identity = userIdentity(USER_ID);
    const calls: string[] = [];
    const request: DeviceMigrationRequest = async <T>(path: string) => {
      calls.push(path);
      if (path.endsWith('/pull')) {
        throw Object.assign(new Error('نسخة غير مُثبَتة'), {
          status: 403,
          code: 'device_migration_unproven',
        });
      }
      return { success: true, consumed: true, identity } as T;
    };

    const result = await runDeviceMigration({
      entries: [guestEntry({ identity })],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([]);
    expect(result.outcomes[0]).toMatchObject({ status: 'refused' });
    expect(calls).toEqual(['/api/device/migration/pull']);
    expect((await factory.databases()).map((row) => row.name)).not.toContain(
      localStoreName('notes', identity)
    );
  });

  it('treats an already confirmed row as cleanup-only', async () => {
    const factory = new IDBFactory();
    const calls: string[] = [];
    const request: DeviceMigrationRequest = async <T>(path: string) => {
      calls.push(path);
      if (path.endsWith('/pull')) {
        throw Object.assign(new Error('اكتمل'), {
          status: 410,
          code: 'device_migration_finished',
        });
      }
      return { success: true, consumed: true, identity: 'guest' } as T;
    };

    const result = await runDeviceMigration({
      entries: [guestEntry()],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([MIGRATION_ID]);
    expect(result.outcomes[0]).toMatchObject({ status: 'finished' });
    expect(calls).toEqual(['/api/device/migration/pull', '/api/device/migration/confirm']);
    expect((await factory.databases()).map((row) => row.name)).not.toContain(
      localStoreName('notes', GUEST_IDENTITY)
    );
  });

  it('defers confirmation to the old page when an older shell did not carry the token', async () => {
    const factory = new IDBFactory();
    const calls: string[] = [];
    const request: DeviceMigrationRequest = async <T>(path: string) => {
      calls.push(path);
      return {
        success: true,
        migrationId: MIGRATION_ID,
        identity: 'guest',
        expiresAt: '2027-01-13T00:00:00.000Z',
        payload: payload('guest'),
      } as T;
    };

    const result = await runDeviceMigration({
      entries: [guestEntry({ cleanupToken: undefined })],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([MIGRATION_ID]);
    expect(calls).toEqual(['/api/device/migration/pull']);
  });

  it('does not confirm when the restored payload names another identity', async () => {
    const factory = new IDBFactory();
    const { request, calls } = requestFor({
      pull: async () => ({
        success: true,
        migrationId: MIGRATION_ID,
        identity: 'guest',
        expiresAt: '2027-01-13T00:00:00.000Z',
        payload: payload(userIdentity(USER_ID)),
      }),
    });

    const result = await runDeviceMigration({
      entries: [guestEntry()],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([]);
    expect(result.outcomes[0]?.status).toBe('failed');
    expect(calls.some((call) => call.includes('/confirm'))).toBe(false);
  });

  it('keeps the copy when confirm has not recorded the pull', async () => {
    const factory = new IDBFactory();
    const { request } = requestFor({
      confirm: async () => ({ success: true, consumed: false, identity: 'guest' }),
    });

    const result = await runDeviceMigration({
      entries: [guestEntry()],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([]);
    expect(result.outcomes[0]?.status).toBe('failed');
  });

  it('reports a missing or expired copy without touching local data', async () => {
    const factory = new IDBFactory();
    const request: DeviceMigrationRequest = async <T>(): Promise<T> => {
      throw Object.assign(new Error('لا توجد نسخة'), {
        status: 404,
        code: 'device_migration_missing',
      });
    };

    const result = await runDeviceMigration({
      entries: [guestEntry({ migrationId: OTHER_ID })],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([]);
    expect(result.outcomes[0]).toMatchObject({ migrationId: OTHER_ID, status: 'missing' });
  });

  it('handles a network failure per identity and reports the error', async () => {
    const factory = new IDBFactory();
    const request: DeviceMigrationRequest = async () => {
      throw new Error('offline');
    };

    const result = await runDeviceMigration({
      entries: [guestEntry()],
      request,
      factory,
    });

    expect(result.confirmed).toEqual([]);
    expect(result.error).toBe('offline');
  });
});

describe('migration bridge helpers', () => {
  it('drops malformed pending entries and normalizes valid ones', () => {
    expect(
      parseDeviceMigrationEntries(
        JSON.stringify([
          {
            migrationId: MIGRATION_ID.toUpperCase(),
            identity: 'guest',
            records: 2,
            bytes: 30,
            cleanupToken: CLEANUP_TOKEN,
          },
          { migrationId: 'bad', identity: 'guest' },
          { migrationId: OTHER_ID, identity: `user:${USER_ID}` },
        ])
      )
    ).toEqual([
      {
        migrationId: MIGRATION_ID,
        identity: 'guest',
        records: 2,
        bytes: 30,
        cleanupToken: CLEANUP_TOKEN,
      },
      { migrationId: OTHER_ID, identity: `user:${USER_ID}`, records: 0, bytes: 0 },
    ]);
  });

  it('reads the shell status and keeps corruption as nothing ran', () => {
    expect(
      readDeviceMigrationStatus(
        '{"phase":"done","identities":2,"records":7,"bytes":80,"confirmed":2,"completedAt":99}'
      )
    ).toEqual({
      phase: 'done',
      identities: 2,
      records: 7,
      bytes: 80,
      confirmed: 2,
      completedAt: 99,
      error: null,
    });
    expect(readDeviceMigrationStatus('not json')).toMatchObject({ phase: 'none' });
  });

  it('treats a JSON null or legacy literal null error as no error (#2594)', () => {
    const status =
      '{"phase":"done","identities":1,"records":1,"bytes":40,"confirmed":1,"completedAt":99,"error":null}';
    expect(readDeviceMigrationStatus(status)).toEqual({
      phase: 'done',
      identities: 1,
      records: 1,
      bytes: 40,
      confirmed: 1,
      completedAt: 99,
      error: null,
    });
    expect(
      readDeviceMigrationStatus(status.replace('"error":null', '"error":"null"')).error
    ).toBeNull();
  });
});
