import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { ChatsLocalStore } from '@/frontend/api/chats/local-store';
import { HabitLocalStore } from '@/frontend/api/habitflow/local-store';
import {
  GUEST_IDENTITY,
  localStoreName,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import {
  DeviceMigrationRestoreError,
  restoreDeviceMigrationPayload,
} from '@/frontend/shared/local-store/migration-restore';
import type { DeviceMigrationPayload } from '@/shared/contracts/device-migration';

/**
 * #2514: the bundle restores raw records through each product's own schema.
 * The properties that matter are that a guest's rows land in the right namespace,
 * a retry overwrites instead of duplicating, and a payload outside the registry
 * is refused rather than opening an arbitrary database.
 */

const MIGRATION_ID = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';
const USER_ID = '11111111-2222-4333-8444-555555555555';

describe('restoreDeviceMigrationPayload', () => {
  it('restores a guest database so the product store reads it', async () => {
    const factory = new IDBFactory();
    const payload: DeviceMigrationPayload = {
      version: 1,
      migrationId: MIGRATION_ID,
      identity: GUEST_IDENTITY,
      databases: [
        {
          name: localStoreName('chats', GUEST_IDENTITY),
          stores: [
            {
              name: 'messages',
              records: [
                {
                  id: 'm1',
                  conversationId: 'c1',
                  senderId: 's1',
                  body: 'مرحبًا',
                  createdAt: '2026-12-14T00:00:00.000Z',
                  clientId: 'm1',
                },
              ],
            },
          ],
        },
      ],
    };

    const result = await restoreDeviceMigrationPayload(payload, { factory });

    expect(result).toEqual({ databases: 1, stores: 1, records: 1 });
    const store = await ChatsLocalStore.open(GUEST_IDENTITY, factory);
    const messages = await store.getMessages('c1');
    expect(messages.map((message) => message.id)).toEqual(['m1']);
    store.close();
  });

  it('keeps a member outbox key and a second restore writes no duplicate', async () => {
    const factory = new IDBFactory();
    const identity = userIdentity(USER_ID);
    const payload: DeviceMigrationPayload = {
      version: 1,
      migrationId: MIGRATION_ID,
      identity,
      databases: [
        {
          name: localStoreName('habitflow', identity),
          stores: [
            {
              name: 'outbox',
              records: [
                {
                  seq: 7,
                  id: 'o1',
                  entity: 'habit',
                  type: 'habit.create',
                  payload: { name: 'قراءة' },
                  createdAt: 1,
                  attempts: 0,
                  status: 'pending',
                  lastError: null,
                  nextAttemptAt: 0,
                },
              ],
            },
          ],
        },
      ],
    };

    await restoreDeviceMigrationPayload(payload, { factory });
    await restoreDeviceMigrationPayload(payload, { factory });

    const store = await HabitLocalStore.open(identity, factory);
    const outbox = await store.getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ seq: 7, id: 'o1' });
    store.close();
  });

  it('refuses a payload outside the contract or the product registry', async () => {
    const factory = new IDBFactory();
    await expect(
      restoreDeviceMigrationPayload(
        {
          version: 1,
          migrationId: MIGRATION_ID,
          identity: GUEST_IDENTITY,
          databases: [
            {
              name: 'habitflow__user:00000000-0000-4000-8000-000000000000',
              stores: [],
            },
          ],
        },
        { factory }
      )
    ).rejects.toBeInstanceOf(DeviceMigrationRestoreError);

    await expect(
      restoreDeviceMigrationPayload(
        {
          version: 1,
          migrationId: MIGRATION_ID,
          identity: GUEST_IDENTITY,
          databases: [{ name: 'retired__guest', stores: [] }],
        },
        { factory }
      )
    ).rejects.toBeInstanceOf(DeviceMigrationRestoreError);
  });

  it('refuses a store that does not exist in the product schema', async () => {
    const factory = new IDBFactory();
    await expect(
      restoreDeviceMigrationPayload(
        {
          version: 1,
          migrationId: MIGRATION_ID,
          identity: GUEST_IDENTITY,
          databases: [
            {
              name: localStoreName('notes', GUEST_IDENTITY),
              stores: [{ name: 'no-such-store', records: [{ id: 'x' }] }],
            },
          ],
        },
        { factory }
      )
    ).rejects.toBeInstanceOf(DeviceMigrationRestoreError);
  });
});
