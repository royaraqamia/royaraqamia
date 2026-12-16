import { z } from 'zod';

/**
 * The device's data crossing the origin change (#2514, ADR-0283).
 *
 * The Local Store is `<product>__<identity>` in IndexedDB, and IndexedDB is
 * origin-scoped. The shell loads `royaraqamia.com` (ADR-0036); the bundle loads
 * `https://localhost` (ADR-0281), so on the update an installed device's rows
 * stay behind. Signed-in rows come back because the store is a mirror; the
 * outbox that had not drained, a guest's rows and the local-only composer
 * drafts do not.
 *
 * One page at the old origin reads what the server cannot reconstruct and
 * uploads it here; the bundle pulls it back in phase 10. This contract is the
 * one shape both halves read, so the page and the puller cannot disagree about
 * what a record is.
 *
 * What the payload is not: it is not a backup. A signed-in product's rows are
 * the server's (the store is a mirror), so only the outbox crosses for those
 * products; the full store crosses for a guest and for a product the server has
 * no copy of (`frontend/shared/local-store/migration-policy.ts` decides, not
 * this contract). Binary caches — chat attachments, blogpress media — never
 * cross: they are tens of megabytes and the product re-fetches or re-sends
 * them, and the page reports what it left behind.
 */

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

/** IndexedDB object-store names in this tree: `drafts`, `readingPosition`, `by_updated`. */
const STORE_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** `<product>__<identity>`, as `localStoreName` builds it. */
const DATABASE_NAME = /^[a-z][a-z0-9-]{0,31}__(?:guest|user:[0-9a-f-]{36})$/;

export const DeviceMigrationStoreSchema = z
  .object({
    name: z.string().regex(STORE_NAME),
    /**
     * The records as the page read them (`getAll()`). A value carries its own
     * key (`keyPath` stores include it), so a restore is a `put` per record and
     * the key type — a string, a number, an epoch — never has to be encoded.
     */
    records: z.array(z.json()).max(DEVICE_MIGRATION_MAX_RECORDS),
  })
  .strict();

export const DeviceMigrationDatabaseSchema = z
  .object({
    name: z.string().regex(DATABASE_NAME),
    stores: z.array(DeviceMigrationStoreSchema).max(DEVICE_MIGRATION_MAX_STORES),
  })
  .strict();

/**
 * One identity's data, as the old origin's page uploads it. A device sends one
 * of these for the remembered account and one for the guest namespace, so the
 * guest's rows are not linked to the account that happens to install the app.
 */
export const DeviceMigrationUploadSchema = z
  .object({
    version: z.literal(DEVICE_MIGRATION_VERSION),
    /** Client-generated and kept on the device, so a retry is the same migration. */
    migrationId: z.uuid(),
    identity: z.string().regex(DEVICE_MIGRATION_IDENTITY),
    databases: z.array(DeviceMigrationDatabaseSchema).max(DEVICE_MIGRATION_MAX_DATABASES),
  })
  .strict()
  .superRefine((payload, ctx) => {
    // One upload is one identity's data. A database named for another identity
    // would be restored into the wrong namespace, so the envelope ties them.
    payload.databases.forEach((database, index) => {
      if (!database.name.endsWith(`__${payload.identity}`)) {
        ctx.addIssue({
          code: 'custom',
          message: `database "${database.name}" does not belong to "${payload.identity}"`,
          path: ['databases', index, 'name'],
        });
      }
    });
  });

export type DeviceMigrationUpload = z.infer<typeof DeviceMigrationUploadSchema>;
export type DeviceMigrationDatabase = z.infer<typeof DeviceMigrationDatabaseSchema>;
/** The records of one store, as the contract's JSON shape (not `unknown[]`). */
export type DeviceMigrationRecords = DeviceMigrationDatabase['stores'][number]['records'];

/** What the page reads, and what the puller will read back in phase 10. */
export interface DeviceMigrationPayload {
  version: typeof DEVICE_MIGRATION_VERSION;
  migrationId: string;
  identity: string;
  databases: DeviceMigrationDatabase[];
}

/**
 * The per-device cleanup proof (#2571). The migration id is a pull capability
 * for one payload, not a right to erase any browser's `guest` namespace; the
 * upload issues this separate secret once, the device keeps it beside the id,
 * and only its SHA-256 hash is stored on the row.
 */
export const DEVICE_MIGRATION_CLEANUP_TOKEN_MAX = 256;

export const DeviceMigrationCleanupTokenSchema = z
  .string()
  .min(1)
  .max(DEVICE_MIGRATION_CLEANUP_TOKEN_MAX);

/** The upload's answer: the id to pull with, when it expires, and its cleanup proof. */
export interface DeviceMigrationUploadResult {
  success: true;
  migrationId: string;
  expiresAt: string;
  cleanupToken: string;
}

/**
 * The body both follow-ups take: the id the page keeps on the device, so a
 * pull, a retry and the confirmation all name the same migration.
 */
export const DeviceMigrationAccessSchema = z
  .object({
    version: z.literal(DEVICE_MIGRATION_VERSION),
    migrationId: z.uuid(),
  })
  .strict();

export type DeviceMigrationAccess = z.infer<typeof DeviceMigrationAccessSchema>;

/**
 * The confirmation additionally presents the device's cleanup token, for a
 * guest row as well as a `user:` row: a consumed row's identity is not a
 * cleanup capability for whoever happens to know its id.
 */
export const DeviceMigrationConfirmSchema = z
  .object({
    version: z.literal(DEVICE_MIGRATION_VERSION),
    migrationId: z.uuid(),
    cleanupToken: DeviceMigrationCleanupTokenSchema,
  })
  .strict();

export type DeviceMigrationConfirm = z.infer<typeof DeviceMigrationConfirmSchema>;

/**
 * What a pull answers. The payload comes back as it was uploaded, so the
 * restore writes the same records the page read; `expiresAt` is what the
 * bundle shows in the diagnostics row when a pull never lands.
 */
export interface DeviceMigrationPullResult {
  success: true;
  migrationId: string;
  identity: string;
  expiresAt: string;
  payload: DeviceMigrationPayload;
}

/**
 * What the confirmation answers. `consumed` is the safety property the page
 * keys on: it deletes the old origin's databases only after the bundle has
 * pulled the copy, and never on its own.
 */
export interface DeviceMigrationConfirmResult {
  success: true;
  consumed: boolean;
  /** The identity whose databases the page may delete, or null when unknown. */
  identity: string | null;
}

/** The row count of one upload, for the page's summary and the server's log. */
export function countDeviceMigrationRecords(payload: DeviceMigrationUpload): number {
  return payload.databases.reduce(
    (total, database) =>
      total + database.stores.reduce((storeTotal, store) => storeTotal + store.records.length, 0),
    0
  );
}
