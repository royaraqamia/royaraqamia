import { GUEST_IDENTITY, type LocalIdentity } from './identity';
import { DEVICE_MIGRATION_CLEANUP_TOKEN_MAX } from '@/shared/contracts/device-migration-constants';

/**
 * The migration ids and their cleanup proofs, kept on the old origin (#2514,
 * #2571). The value beside one identity used to be the bare migration id; it is
 * now a JSON record holding the id and the per-device cleanup token the upload
 * issued, so a cleanup can match the confirmation against what this device
 * uploaded before deleting anything.
 */
const STORAGE_PREFIX = 'royaraqamia:device-migration:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_IDENTITY = /^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeviceMigrationLocalRecord {
  identity: LocalIdentity;
  migrationId: string;
  cleanupToken: string | null;
}

export interface DeviceMigrationUploadRecord extends DeviceMigrationLocalRecord {
  cleanupToken: string;
}

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function identityFromKey(key: string): LocalIdentity | null {
  if (!key.startsWith(STORAGE_PREFIX)) return null;
  const value = key.slice(STORAGE_PREFIX.length);
  if (value === GUEST_IDENTITY) return value;
  if (USER_IDENTITY.test(value)) return value as LocalIdentity;
  return null;
}

function cleanupTokenOf(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= DEVICE_MIGRATION_CLEANUP_TOKEN_MAX
    ? value
    : null;
}

/** Generates the client-side cleanup secret; the server hashes it and stores no raw copy. */
export function createCleanupToken(): string {
  try {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    return `${random.replace(/-/g, '')}${Math.random().toString(36).slice(2)}`;
  }
}

function parseRecord(
  raw: string | null
): { migrationId: string; cleanupToken: string | null } | null {
  if (!raw) return null;
  if (UUID.test(raw)) return { migrationId: raw, cleanupToken: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const value = parsed as Record<string, unknown>;
    if (typeof value.migrationId !== 'string' || !UUID.test(value.migrationId)) return null;
    return {
      migrationId: value.migrationId,
      cleanupToken: cleanupTokenOf(value.cleanupToken),
    };
  } catch {
    return null;
  }
}

function encodeRecord(migrationId: string, cleanupToken: string): string {
  return JSON.stringify({ migrationId, cleanupToken });
}

/** One identity's stored record, without creating or minting anything. */
export function readMigrationRecord(
  identity: LocalIdentity,
  storage: Storage | null = defaultStorage()
): DeviceMigrationLocalRecord | null {
  if (!storage) return null;
  const parsed = parseRecord(storage.getItem(`${STORAGE_PREFIX}${identity}`));
  return parsed ? { identity, ...parsed } : null;
}

/** The identity's record for an upload, minting an id and/or cleanup token once. */
export function ensureMigrationRecord(
  identity: LocalIdentity,
  storage: Storage | null = defaultStorage()
): DeviceMigrationUploadRecord {
  const existing = readMigrationRecord(identity, storage);
  const migrationId = existing?.migrationId ?? crypto.randomUUID();
  const cleanupToken = existing?.cleanupToken ?? createCleanupToken();
  const safeMigrationId = UUID.test(migrationId) ? migrationId : crypto.randomUUID();
  storage?.setItem(`${STORAGE_PREFIX}${identity}`, encodeRecord(safeMigrationId, cleanupToken));
  return { identity, migrationId: safeMigrationId, cleanupToken };
}

/** Saves the token the server answered with, keeping the same pair on retries. */
export function saveMigrationRecord(
  identity: LocalIdentity,
  migrationId: string,
  cleanupToken: string,
  storage: Storage | null = defaultStorage()
): void {
  storage?.setItem(`${STORAGE_PREFIX}${identity}`, encodeRecord(migrationId, cleanupToken));
}

/** Every id-and-token pair this device stored, keyed by its migration id. */
export function findMigrationRecord(
  migrationId: string,
  storage: Storage | null = defaultStorage()
): DeviceMigrationLocalRecord | null {
  if (!storage) return null;
  const wanted = migrationId.toLowerCase();
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
    const identity = identityFromKey(key);
    if (!identity) continue;
    const parsed = parseRecord(storage.getItem(key));
    if (parsed && parsed.migrationId.toLowerCase() === wanted) {
      return { identity, ...parsed };
    }
  }
  return null;
}
