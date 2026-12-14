import { describe, expect, it } from 'vitest';

import {
  DEVICE_MIGRATION_VERSION,
  DeviceMigrationUploadSchema,
  countDeviceMigrationRecords,
} from '@/shared/contracts/device-migration';

const MIGRATION_ID = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';
const USER_ID = '11111111-2222-4333-8444-555555555555';

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: DEVICE_MIGRATION_VERSION,
    migrationId: MIGRATION_ID,
    identity: 'guest',
    databases: [
      {
        name: 'habitflow__guest',
        stores: [{ name: 'habits', records: [{ id: 'h1', name: 'قراءة', updatedAt: 1 }] }],
      },
    ],
    ...overrides,
  };
}

describe('the device migration contract', () => {
  it('accepts a guest payload and counts its records', () => {
    const parsed = DeviceMigrationUploadSchema.safeParse(payload());

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(countDeviceMigrationRecords(parsed.data)).toBe(1);
  });

  it('accepts a user identity with its own database name', () => {
    const parsed = DeviceMigrationUploadSchema.safeParse(
      payload({
        identity: `user:${USER_ID}`,
        databases: [
          {
            name: `drafts__user:${USER_ID}`,
            stores: [{ name: 'drafts', records: [] }],
          },
        ],
      })
    );

    expect(parsed.success).toBe(true);
  });

  it('refuses a version this puller does not know', () => {
    expect(DeviceMigrationUploadSchema.safeParse(payload({ version: 2 })).success).toBe(false);
  });

  it('refuses an identity that is neither guest nor a user uuid', () => {
    expect(DeviceMigrationUploadSchema.safeParse(payload({ identity: 'user:abc' })).success).toBe(
      false
    );
    expect(
      DeviceMigrationUploadSchema.safeParse(payload({ identity: 'user:11111111-2222-4333-8444' }))
        .success
    ).toBe(false);
  });

  it('refuses a database named for another identity', () => {
    const parsed = DeviceMigrationUploadSchema.safeParse(
      payload({
        identity: 'guest',
        databases: [{ name: `habitflow__user:${USER_ID}`, stores: [] }],
      })
    );

    expect(parsed.success).toBe(false);
  });

  it('refuses a field the contract does not have', () => {
    expect(
      DeviceMigrationUploadSchema.safeParse(payload({ session: 'secret', origin: 'x' })).success
    ).toBe(false);
  });

  it('refuses a store name that is not an object store', () => {
    const parsed = DeviceMigrationUploadSchema.safeParse(
      payload({
        databases: [{ name: 'habitflow__guest', stores: [{ name: '../etc', records: [] }] }],
      })
    );

    expect(parsed.success).toBe(false);
  });
});
