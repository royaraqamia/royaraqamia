import {
  DEVICE_MIGRATION_MAX_BYTES,
  DEVICE_MIGRATION_VERSION,
} from '@/shared/contracts/device-migration-constants';
import type {
  DeviceMigrationDatabase,
  DeviceMigrationPayload,
  DeviceMigrationRecords,
} from '@/shared/contracts/device-migration';
import { localStoreName, type LocalIdentity } from './identity';
import {
  DEVICE_MIGRATION_NEVER,
  migratesWholeDatabase,
  migrationProducts,
  storesToMigrate,
} from './migration-policy';

/**
 * Reads the origin's device data for the migration page (#2514).
 *
 * It reads, it never writes: the old origin keeps its copy until the bundle's
 * pull confirms (phase 10), which is also the rollback's safety net. A database
 * is opened without a version, so an absent one is never created by listing —
 * `indexedDB.open(name)` on a missing database would otherwise mint an empty
 * one and make the next check lie.
 *
 * The browser API is `indexedDB.databases()`, which a Chromium WebView has. It
 * is not a fallback path: guessing the names instead would create or miss
 * databases, so an engine without it fails loudly and the page says the update
 * needs the app's own WebView.
 */

/** The device could not enumerate its databases, so nothing was read. */
export class DeviceEnumerationUnavailableError extends Error {
  constructor() {
    super('indexedDB.databases() is unavailable');
    this.name = 'DeviceEnumerationUnavailableError';
  }
}

/** One database disappeared between listing and opening; it is skipped. */
export class DeviceDatabaseMissingError extends Error {
  constructor(name: string) {
    super(`database ${name} disappeared`);
    this.name = 'DeviceDatabaseMissingError';
  }
}

/** The payload is over the upload ceiling; nothing was uploaded. */
export class DeviceMigrationTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(`device data is ${bytes} bytes, over the ${DEVICE_MIGRATION_MAX_BYTES} ceiling`);
    this.name = 'DeviceMigrationTooLargeError';
  }
}

export interface DeviceMigrationExport {
  payload: DeviceMigrationPayload;
  /** Records the payload carries, across every database. */
  records: number;
  /** The serialised size the server will be asked to accept. */
  bytes: number;
  /** Whether the payload carries any store at all (a fresh install has none). */
  empty: boolean;
}

type DatabaseInfo = { name?: string };

/** The databases this origin holds, filtered to the Local Store's names. */
export async function identityDatabases(
  factory: IDBFactory,
  identity: LocalIdentity
): Promise<string[]> {
  const databases = (factory as IDBFactory & { databases?: () => Promise<DatabaseInfo[]> })
    .databases;
  if (typeof databases !== 'function') throw new DeviceEnumerationUnavailableError();

  const products = migrationProducts();
  const wanted = new Set(products.map((product) => localStoreName(product, identity)));
  const rows = await databases.call(factory);
  return rows
    .map((row) => row.name)
    .filter((name): name is string => typeof name === 'string' && wanted.has(name))
    .sort((left, right) => left.localeCompare(right));
}

/** Opens an existing database without creating one, then aborts the upgrade if it is gone. */
function openExisting(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name);
    request.onupgradeneeded = () => {
      // A miss between `databases()` and `open()` creates version 1. Abort it
      // rather than leave an empty database the next migration would read.
      request.transaction?.abort();
      reject(new DeviceDatabaseMissingError(name));
    };
    request.onerror = () => reject(request.error ?? new DeviceDatabaseMissingError(name));
    request.onblocked = () => reject(request.error ?? new DeviceDatabaseMissingError(name));
    request.onsuccess = () => resolve(request.result);
  });
}

function allRecords(db: IDBDatabase, storeName: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readonly');
    const request = transaction.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result as unknown[]);
    request.onerror = () => reject(request.error);
  });
}

/**
 * The records as JSON, which is what the contract stores and what `fetch` will
 * send anyway. A structured-clone value that JSON cannot represent (a Blob, a
 * cycle) is a bug in the store, not a reason to upload something the puller
 * cannot restore, so it throws here rather than reaching the network.
 */
function toJsonRecords(rows: unknown[]): DeviceMigrationRecords {
  return JSON.parse(JSON.stringify(rows)) as DeviceMigrationRecords;
}

/** The product a database name belongs to, or null for a name outside the registry. */
function productOf(name: string): string | null {
  const separator = name.indexOf('__');
  return separator > 0 ? name.slice(0, separator) : null;
}

/**
 * Every store of one identity that the migration policy says crosses, with its
 * records. A store the policy names but the database does not hold is skipped,
 * and an empty store is not carried: an absent store and an empty one restore
 * the same, and the payload stays small.
 */
export async function exportIdentityData(options: {
  identity: LocalIdentity;
  migrationId: string;
  factory?: IDBFactory;
  maxBytes?: number;
}): Promise<DeviceMigrationExport> {
  const {
    identity,
    migrationId,
    factory = indexedDB,
    maxBytes = DEVICE_MIGRATION_MAX_BYTES,
  } = options;

  const databases: DeviceMigrationDatabase[] = [];
  let records = 0;

  for (const name of await identityDatabases(factory, identity)) {
    const product = productOf(name);
    if (product === null) continue;

    let db: IDBDatabase;
    try {
      db = await openExisting(factory, name);
    } catch (error) {
      if (error instanceof DeviceDatabaseMissingError) continue;
      throw error;
    }

    try {
      const present = Array.from(db.objectStoreNames);
      const wanted = migratesWholeDatabase(identity)
        ? present.filter((store) => !DEVICE_MIGRATION_NEVER.includes(store))
        : storesToMigrate(product, identity).filter((store) => present.includes(store));

      const stores: DeviceMigrationDatabase['stores'] = [];
      for (const store of wanted.sort()) {
        const rows = await allRecords(db, store);
        if (rows.length === 0) continue;
        stores.push({ name: store, records: toJsonRecords(rows) });
        records += rows.length;
      }

      if (stores.length > 0) databases.push({ name, stores });
    } finally {
      db.close();
    }
  }

  const payload: DeviceMigrationPayload = {
    version: DEVICE_MIGRATION_VERSION,
    migrationId,
    identity,
    databases,
  };

  const bytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (bytes > maxBytes) throw new DeviceMigrationTooLargeError(bytes);

  return { payload, records, bytes, empty: records === 0 };
}
