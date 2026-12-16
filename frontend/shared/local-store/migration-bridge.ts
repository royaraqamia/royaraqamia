import type { LocalIdentity } from '@/frontend/shared/local-store/identity';

/**
 * The shell's hand-off for the one-time origin migration (#2514, ADR-0283).
 *
 * `https://royaraqamia.com/migrate` reads and uploads the old origin's Local
 * Store, while the bundle at `https://localhost` pulls and restores it. Neither
 * origin can read the other's `localStorage`, so the shell keeps the migration
 * ids in native prefs and exposes them to both own documents through this
 * bridge. The bridge is attached only while one of our two documents is loaded
 * (`MainActivity.applyShellBridges`).
 *
 * `handoff` records what the old page uploaded; `restoreResult` records what
 * the bundle pulled and confirmed; `cleaned` removes the ids the old page
 * deleted after that confirmation. Only when nothing is left does the shell
 * call the migration done.
 */

export interface DeviceMigrationEntry {
  migrationId: string;
  identity: LocalIdentity;
  records: number;
  bytes: number;
  /** The device's cleanup proof (#2571), absent on entries from an older shell. */
  cleanupToken?: string;
}

export type DeviceMigrationPhase =
  'none' | 'uploading' | 'awaiting-restore' | 'awaiting-cleanup' | 'done';

export interface DeviceMigrationStatus {
  phase: DeviceMigrationPhase;
  identities: number;
  records: number;
  bytes: number;
  confirmed: number;
  completedAt: number | null;
  error: string | null;
}

export const EMPTY_DEVICE_MIGRATION_STATUS: DeviceMigrationStatus = {
  phase: 'none',
  identities: 0,
  records: 0,
  bytes: 0,
  confirmed: 0,
  completedAt: null,
  error: null,
};

export interface DeviceMigrationBridge {
  pending?: () => string;
  status?: () => string;
  handoff?: (json: string) => void;
  restoreResult?: (json: string) => void;
  cleaned?: (json: string) => void;
  noData?: () => void;
}

export function deviceMigrationBridge(): DeviceMigrationBridge | undefined {
  const candidate = (globalThis as { RoyShellMigration?: DeviceMigrationBridge }).RoyShellMigration;
  return typeof candidate === 'object' && candidate !== null ? candidate : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTITY = /^(?:guest|user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The entries the old page uploaded, with anything malformed dropped. */
export function parseDeviceMigrationEntries(
  raw: string | null | undefined
): DeviceMigrationEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: DeviceMigrationEntry[] = [];
    for (const value of parsed) {
      if (typeof value !== 'object' || value === null) continue;
      const entry = value as Record<string, unknown>;
      if (
        typeof entry.migrationId === 'string' &&
        UUID.test(entry.migrationId) &&
        typeof entry.identity === 'string' &&
        IDENTITY.test(entry.identity)
      ) {
        const parsedEntry: DeviceMigrationEntry = {
          migrationId: entry.migrationId.toLowerCase(),
          identity:
            entry.identity === 'guest'
              ? 'guest'
              : (`user:${entry.identity.slice(5)}` as LocalIdentity),
          records: typeof entry.records === 'number' && entry.records >= 0 ? entry.records : 0,
          bytes: typeof entry.bytes === 'number' && entry.bytes >= 0 ? entry.bytes : 0,
        };
        if (
          typeof entry.cleanupToken === 'string' &&
          entry.cleanupToken.length > 0 &&
          entry.cleanupToken.length <= 256
        ) {
          parsedEntry.cleanupToken = entry.cleanupToken;
        }
        entries.push(parsedEntry);
      }
    }
    return entries;
  } catch {
    return [];
  }
}

const PHASES: readonly DeviceMigrationPhase[] = [
  'none',
  'uploading',
  'awaiting-restore',
  'awaiting-cleanup',
  'done',
];

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** Reads the shell's status JSON; absence or corruption is "nothing ran". */
export function readDeviceMigrationStatus(raw: string | null | undefined): DeviceMigrationStatus {
  if (!raw) return { ...EMPTY_DEVICE_MIGRATION_STATUS };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { ...EMPTY_DEVICE_MIGRATION_STATUS };
    }
    const value = parsed as Record<string, unknown>;
    const phase = PHASES.includes(value.phase as DeviceMigrationPhase)
      ? (value.phase as DeviceMigrationPhase)
      : 'none';
    return {
      phase,
      identities: nonNegative(value.identities),
      records: nonNegative(value.records),
      bytes: nonNegative(value.bytes),
      confirmed: nonNegative(value.confirmed),
      completedAt:
        typeof value.completedAt === 'number' && Number.isFinite(value.completedAt)
          ? value.completedAt
          : null,
      error:
        typeof value.error === 'string' && value.error.trim() !== '' && value.error !== 'null'
          ? value.error
          : null,
    };
  } catch {
    return { ...EMPTY_DEVICE_MIGRATION_STATUS };
  }
}
