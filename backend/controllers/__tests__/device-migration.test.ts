import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRecord = vi.fn();
const mockPull = vi.fn();
const mockConfirm = vi.fn();
const mockOptionalUser = vi.fn();
const mockResolveUser = vi.fn();
const mockInfo = vi.fn();
const mockError = vi.fn();

vi.mock('@/backend/config/device-migration', () => ({
  createDeviceMigrationService: () => ({
    record: (...args: unknown[]) => mockRecord(...args),
    pull: (...args: unknown[]) => mockPull(...args),
    confirm: (...args: unknown[]) => mockConfirm(...args),
  }),
}));
vi.mock('@/backend/middleware/auth-guard', () => ({
  getOptionalUser: () => mockOptionalUser(),
}));
vi.mock('@/backend/transport/session-or-bearer-handler', () => ({
  resolveBearerOrSessionUser: (authorization: string | null) => mockResolveUser(authorization),
}));
vi.mock('@/backend/shared/logger', () => ({
  logger: {
    info: (...args: unknown[]) => mockInfo(...args),
    warn: vi.fn(),
    error: (...args: unknown[]) => mockError(...args),
  },
}));

import {
  confirmDeviceMigration,
  pullDeviceMigration,
  recordDeviceMigration,
} from '@/backend/controllers/device-migration';
import {
  DeviceMigrationNotFoundError,
  DeviceMigrationUnprovenError,
} from '@/backend/services/device/device-migration-service';

const MIGRATION_ID = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';
const USER_ID = '11111111-2222-4333-8444-555555555555';

function payload(identity = 'guest'): Record<string, unknown> {
  return {
    version: 1,
    migrationId: MIGRATION_ID,
    identity,
    databases: [
      {
        name: identity === 'guest' ? 'habitflow__guest' : `habitflow__user:${USER_ID}`,
        stores: [{ name: 'outbox', records: [{ seq: 1, type: 'habit.create' }] }],
      },
    ],
  };
}

const RESULT = {
  success: true,
  migrationId: MIGRATION_ID,
  expiresAt: '2027-01-13T00:00:00.000Z',
};

describe('recordDeviceMigration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRecord.mockResolvedValue(RESULT);
    mockOptionalUser.mockResolvedValue({ user: null, client: null });
  });

  it('records a guest payload as unproven and answers with the id to pull', async () => {
    const result = await recordDeviceMigration(payload());

    expect(result).toMatchObject({
      status: 200,
      body: { success: true, migrationId: MIGRATION_ID, expiresAt: RESULT.expiresAt },
    });
    expect(mockRecord).toHaveBeenCalledWith({
      payload: expect.objectContaining({ identity: 'guest' }),
      proven: false,
      userId: null,
    });
  });

  it('proves a user identity only when the session names the same account', async () => {
    mockOptionalUser.mockResolvedValue({ user: { id: USER_ID }, client: null });

    await recordDeviceMigration(payload(`user:${USER_ID}`));

    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({ proven: true, userId: USER_ID })
    );
  });

  it('keeps an expired session’s payload unproven rather than losing it', async () => {
    mockOptionalUser.mockResolvedValue({
      user: { id: '99999999-8888-4777-8666-555555555555' },
      client: null,
    });

    await recordDeviceMigration(payload(`user:${USER_ID}`));

    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({ proven: false, userId: null })
    );
  });

  it('refuses a body the contract does not recognise, before any write', async () => {
    const result = await recordDeviceMigration({ ...payload(), version: 2 });

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, error: 'بيانات النَّقل غير صالحة.' },
    });
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('answers 503 when the row cannot be written, so the page retries', async () => {
    mockRecord.mockRejectedValue(new Error('insert failed'));

    const result = await recordDeviceMigration(payload());

    expect(result.status).toBe(503);
    expect(mockError).toHaveBeenCalled();
  });

  it('logs sizes and counts, never a record', async () => {
    await recordDeviceMigration(payload());

    const context = mockInfo.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(context).sort()).toEqual([
      'bytes',
      'databases',
      'identity',
      'migrationId',
      'proven',
      'records',
    ]);
  });
});

const PULLED = {
  success: true as const,
  migrationId: MIGRATION_ID,
  identity: 'guest',
  expiresAt: '2027-01-13T00:00:00.000Z',
  payload: {
    version: 1 as const,
    migrationId: MIGRATION_ID,
    identity: 'guest',
    databases: [{ name: 'habitflow__guest', stores: [{ name: 'outbox', records: [{ seq: 1 }] }] }],
  },
};

describe('pullDeviceMigration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveUser.mockResolvedValue(null);
  });

  it('hands a guest copy to the id alone', async () => {
    mockPull.mockResolvedValue(PULLED);

    const result = await pullDeviceMigration({ version: 1, migrationId: MIGRATION_ID });

    expect(result).toMatchObject({ status: 200, body: PULLED });
    expect(mockPull).toHaveBeenCalledWith({ migrationId: MIGRATION_ID, userId: null });
    expect(mockResolveUser).toHaveBeenCalledWith(null);
  });

  it('passes the credential to the service, which proves a user identity', async () => {
    mockPull.mockResolvedValue({ ...PULLED, identity: `user:${USER_ID}` });
    mockResolveUser.mockResolvedValue({ id: USER_ID, email: 'member@example.com' });

    await pullDeviceMigration({ version: 1, migrationId: MIGRATION_ID }, 'Bearer token');

    expect(mockPull).toHaveBeenCalledWith({ migrationId: MIGRATION_ID, userId: USER_ID });
    expect(mockResolveUser).toHaveBeenCalledWith('Bearer token');
  });

  it('confirms a member row with the bundle’s Bearer token', async () => {
    mockConfirm.mockResolvedValue({ success: true, consumed: true, identity: `user:${USER_ID}` });
    mockResolveUser.mockResolvedValue({ id: USER_ID, email: 'member@example.com' });

    const result = await confirmDeviceMigration(
      { version: 1, migrationId: MIGRATION_ID },
      'Bearer token'
    );

    expect(result).toMatchObject({ status: 200, body: { consumed: true } });
    expect(mockConfirm).toHaveBeenCalledWith({
      migrationId: MIGRATION_ID,
      userId: USER_ID,
    });
    expect(mockResolveUser).toHaveBeenCalledWith('Bearer token');
  });

  it('refuses an unproven identity with the shared refusal envelope', async () => {
    mockPull.mockRejectedValue(new DeviceMigrationUnprovenError());

    const result = await pullDeviceMigration({ version: 1, migrationId: MIGRATION_ID });

    expect(result).toMatchObject({
      status: 403,
      body: { success: false, code: 'device_migration_unproven' },
    });
  });

  it('answers 404 when the id names nothing, so the client stops retrying', async () => {
    mockPull.mockRejectedValue(new DeviceMigrationNotFoundError());

    const result = await pullDeviceMigration({ version: 1, migrationId: MIGRATION_ID });

    expect(result).toMatchObject({ status: 404, body: { code: 'device_migration_missing' } });
  });

  it('refuses a body the contract does not recognise', async () => {
    const result = await pullDeviceMigration({ migrationId: MIGRATION_ID });

    expect(result).toMatchObject({ status: 400, body: { code: 'device_migration_invalid' } });
    expect(mockPull).not.toHaveBeenCalled();
  });
});

describe('confirmDeviceMigration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveUser.mockResolvedValue(null);
  });

  it('answers whether the bundle pulled, and with the identity to delete', async () => {
    mockConfirm.mockResolvedValue({ success: true, consumed: true, identity: 'guest' });

    const result = await confirmDeviceMigration({ version: 1, migrationId: MIGRATION_ID });

    expect(result).toMatchObject({
      status: 200,
      body: { success: true, consumed: true, identity: 'guest' },
    });
  });

  it('answers "not consumed" so the page keeps its copy', async () => {
    mockConfirm.mockResolvedValue({ success: true, consumed: false, identity: 'guest' });

    const result = await confirmDeviceMigration({ version: 1, migrationId: MIGRATION_ID });

    expect(result).toMatchObject({ status: 200, body: { consumed: false } });
  });
});
