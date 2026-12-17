/** The device-migration contract's values, apart from its schemas. */

import type { DeviceMigrationUpload } from './device-migration';

/** The payload's own version, so a puller can refuse a shape it does not know. */
export const DEVICE_MIGRATION_VERSION = 1;

/**
 * The upload's ceiling. Five megabytes of records is far more than the four
 * things that cross (an outbox, a guest's tables, composer drafts) and small
 * enough that an anonymous endpoint is not a free data store.
 */
export const DEVICE_MIGRATION_MAX_BYTES = 5 * 1024 * 1024;

/** A device has ten products; the cap leaves room for a retired database. */
export const DEVICE_MIGRATION_MAX_DATABASES = 16;

export const DEVICE_MIGRATION_MAX_STORES = 12;

/** Per store, not per payload: a guest's flashcards are the largest table. */
export const DEVICE_MIGRATION_MAX_RECORDS = 20_000;

/** How long the uploaded copy lives when nothing pulls it. */
export const DEVICE_MIGRATION_RETENTION_DAYS = 30;

/**
 * `guest`, or a signed-in identity as `user:<uuid>`. The store names a
 * namespace, not a credential: a pull still needs the session or the migration
 * id, which is why the identity alone proves nothing.
 */
export const DEVICE_MIGRATION_IDENTITY =
  /^(?:guest|user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * The per-device cleanup proof (#2571). The migration id is a pull capability
 * for one payload, not a right to erase any browser's `guest` namespace; the
 * upload issues this separate secret once, the device keeps it beside the id,
 * and only its SHA-256 hash is stored on the row.
 */
export const DEVICE_MIGRATION_CLEANUP_TOKEN_MAX = 256;

/** The row count of one upload, for the page's summary and the server's log. */
export function countDeviceMigrationRecords(payload: DeviceMigrationUpload): number {
  return payload.databases.reduce(
    (total, database) =>
      total + database.stores.reduce((storeTotal, store) => storeTotal + store.records.length, 0),
    0
  );
}
