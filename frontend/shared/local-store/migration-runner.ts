import {
  restoreDeviceMigrationPayload,
  type DeviceMigrationRestoreResult,
} from '@/frontend/shared/local-store/migration-restore';
import { DEVICE_MIGRATION_VERSION } from '@/shared/contracts/device-migration-constants';
import {
  DeviceMigrationUploadSchema,
  type DeviceMigrationConfirmResult,
  type DeviceMigrationPullResult,
} from '@/shared/contracts/device-migration';
import type { DeviceMigrationEntry } from '@/frontend/shared/local-store/migration-bridge';

/**
 * The pull, restore and confirm loop for the bundle (#2514, ADR-0283).
 *
 * One identity's copy is pulled by its migration id, validated against the same
 * contract the old page uploaded through, written into `https://localhost`'s
 * Local Store, and confirmed only after the write landed. A `410
 * device_migration_finished` on a retry is not a failure: the server says this
 * copy was already pulled and confirmed, so only the old-origin cleanup is
 * still owed. An unproven `user:` copy is left alone — its old origin's copy is
 * the rollback's safety net until a sign-in proves the account.
 */

export type DeviceMigrationOutcomeStatus =
  'restored' | 'finished' | 'refused' | 'expired' | 'missing' | 'failed';

export interface DeviceMigrationOutcome {
  migrationId: string;
  identity: string;
  status: DeviceMigrationOutcomeStatus;
  databases: number;
  records: number;
  error: string | null;
}

export interface DeviceMigrationRunResult {
  outcomes: DeviceMigrationOutcome[];
  /** Ids the server says were pulled, ready for the old origin to delete. */
  confirmed: string[];
  restored: DeviceMigrationRestoreResult;
  error: string | null;
}

export interface DeviceMigrationRequest {
  <T>(path: string, options: { method: string; body: string }): Promise<T>;
}

export interface RunDeviceMigrationInput {
  entries: readonly DeviceMigrationEntry[];
  request: DeviceMigrationRequest;
  factory?: IDBFactory;
}

interface FailureLike {
  status?: unknown;
  code?: unknown;
  message?: unknown;
}

function failureOf(error: unknown): {
  status: number | null;
  code: string | null;
  message: string;
} {
  if (typeof error !== 'object' || error === null) {
    return { status: null, code: null, message: String(error) };
  }
  const failure = error as FailureLike;
  return {
    status: typeof failure.status === 'number' ? failure.status : null,
    code: typeof failure.code === 'string' ? failure.code : null,
    message: typeof failure.message === 'string' ? failure.message : String(error),
  };
}

function accessBody(migrationId: string): string {
  return JSON.stringify({ version: DEVICE_MIGRATION_VERSION, migrationId });
}

function confirmBody(migrationId: string, cleanupToken: string): string {
  return JSON.stringify({
    version: DEVICE_MIGRATION_VERSION,
    migrationId,
    cleanupToken,
  });
}

async function confirm(
  call: DeviceMigrationRequest,
  entry: DeviceMigrationEntry
): Promise<boolean> {
  // An entry handed over by an older shell has no cleanup token in its pending
  // list; the old origin still holds the token beside the id, so its cleanup
  // page presents the proof when the shell returns there. Do not confirm
  // server-side without it: the proof is required for every identity (#2571).
  if (!entry.cleanupToken) return true;
  const result = await call<DeviceMigrationConfirmResult>('/api/device/migration/confirm', {
    method: 'POST',
    body: confirmBody(entry.migrationId, entry.cleanupToken),
  });
  return result.consumed === true;
}

function outcome(
  entry: DeviceMigrationEntry,
  status: DeviceMigrationOutcomeStatus,
  values: Partial<Pick<DeviceMigrationOutcome, 'databases' | 'records' | 'error'>> = {}
): DeviceMigrationOutcome {
  return {
    migrationId: entry.migrationId,
    identity: entry.identity,
    status,
    databases: values.databases ?? 0,
    records: values.records ?? 0,
    error: values.error ?? null,
  };
}

export async function runDeviceMigration(
  input: RunDeviceMigrationInput
): Promise<DeviceMigrationRunResult> {
  const outcomes: DeviceMigrationOutcome[] = [];
  const confirmed: string[] = [];
  const restored: DeviceMigrationRestoreResult = { databases: 0, stores: 0, records: 0 };

  for (const entry of input.entries) {
    try {
      let pulled: DeviceMigrationPullResult;
      try {
        pulled = await input.request<DeviceMigrationPullResult>('/api/device/migration/pull', {
          method: 'POST',
          body: accessBody(entry.migrationId),
        });
      } catch (error) {
        const failure = failureOf(error);
        if (failure.status === 410 && failure.code === 'device_migration_finished') {
          if (await confirm(input.request, entry)) {
            confirmed.push(entry.migrationId);
            outcomes.push(outcome(entry, 'finished'));
          } else {
            outcomes.push(outcome(entry, 'failed', { error: failure.message }));
          }
          continue;
        }
        if (failure.status === 403 && failure.code === 'device_migration_unproven') {
          outcomes.push(outcome(entry, 'refused', { error: failure.message }));
          continue;
        }
        if (failure.status === 404) {
          outcomes.push(outcome(entry, 'missing', { error: failure.message }));
          continue;
        }
        if (failure.status === 410) {
          outcomes.push(outcome(entry, 'expired', { error: failure.message }));
          continue;
        }
        outcomes.push(outcome(entry, 'failed', { error: failure.message }));
        continue;
      }

      const parsed = DeviceMigrationUploadSchema.safeParse(pulled.payload);
      if (
        !parsed.success ||
        pulled.migrationId !== entry.migrationId ||
        parsed.data.migrationId !== entry.migrationId ||
        parsed.data.identity !== entry.identity ||
        pulled.identity !== entry.identity
      ) {
        outcomes.push(
          outcome(entry, 'failed', { error: 'the pulled copy does not match its identity' })
        );
        continue;
      }

      const written = await restoreDeviceMigrationPayload(parsed.data, {
        factory: input.factory,
      });
      if (!(await confirm(input.request, entry))) {
        outcomes.push(
          outcome(entry, 'failed', {
            databases: written.databases,
            records: written.records,
            error: 'the server has not recorded the pull',
          })
        );
        continue;
      }

      restored.databases += written.databases;
      restored.stores += written.stores;
      restored.records += written.records;
      confirmed.push(entry.migrationId);
      outcomes.push(
        outcome(entry, 'restored', {
          databases: written.databases,
          records: written.records,
        })
      );
    } catch (error) {
      outcomes.push(outcome(entry, 'failed', { error: failureOf(error).message }));
    }
  }

  return {
    outcomes,
    confirmed,
    restored,
    error: outcomes.find((entry) => entry.error !== null)?.error ?? null,
  };
}
