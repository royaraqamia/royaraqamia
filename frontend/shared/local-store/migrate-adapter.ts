import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import { OUTBOX_STORE } from '@/frontend/shared/local-store/outbox';

/**
 * Resumable copy of one product's Local Store from IndexedDB to a native
 * adapter (#2620, Phase 1).
 *
 * The source stays untouched until the target has every record, every Outbox
 * row and a versioned migration marker. A process killed anywhere before the
 * marker is safe to resume: record writes use their own keys and Outbox rows
 * keep their original `seq`, so a retry overwrites rather than duplicates. The
 * source is cleared only after the marker lands, which is the rollback gate:
 * a failed or refused migration leaves the IndexedDB database the old path
 * still reads.
 */
export const LOCAL_STORE_META_STORE = '__local_store_meta';

export interface MigrateLocalStoreOptions {
  /** Product prefix, e.g. `notes`; names the marker. */
  product: string;
  /** Schema marker version; bump when the migrated shape changes. */
  version: number;
  /** Record stores to copy (excluding the Outbox store). */
  recordStores: readonly string[];
  /** False for a product with no Outbox store (Drafts); defaults to true. */
  hasOutbox?: boolean;
  source: LocalStoreAdapter | null;
  target: LocalStoreAdapter;
  /** Clear the source stores after the marker lands (default true). */
  cleanupSource?: boolean;
}

export interface LocalStoreMigrationResult {
  /** True when this call copied the data; false when the marker already existed. */
  migrated: boolean;
  records: number;
  outbox: number;
}

interface MigrationMarker {
  key: string;
  version: number;
  completedAt: number;
  records: number;
  outbox: number;
}

function markerKey(product: string): string {
  return `migration:${product}`;
}

async function cleanupSource(
  source: LocalStoreAdapter | null,
  recordStores: readonly string[],
  hasOutbox: boolean
): Promise<void> {
  if (!source) return;
  const stores = hasOutbox ? [...new Set([...recordStores, OUTBOX_STORE])] : [...recordStores];
  await source.clear(stores);
}

export async function migrateLocalStoreToAdapter(
  options: MigrateLocalStoreOptions
): Promise<LocalStoreMigrationResult> {
  const { product, version, recordStores, source, target } = options;
  const cleanup = options.cleanupSource ?? true;
  const hasOutbox = options.hasOutbox ?? true;
  const key = markerKey(product);
  const existing = await target.getOne<MigrationMarker>(LOCAL_STORE_META_STORE, key);
  if (existing && typeof existing.version === 'number' && existing.version >= version) {
    if (cleanup) await cleanupSource(source, recordStores, hasOutbox);
    return { migrated: false, records: 0, outbox: 0 };
  }

  let records = 0;
  if (source) {
    for (const store of recordStores) {
      const rows = await source.readAll<unknown>(store);
      if (rows.length === 0) continue;
      const committed = await target.commitChanges(rows.map((row) => ({ store, put: row })));
      if (!committed) throw new Error(`local store migration refused records for ${store}`);
      records += rows.length;
    }

    const outbox = hasOutbox ? await source.getOutbox() : [];
    if (outbox.length > 0) {
      if (!(await target.putOutboxEntries(outbox))) {
        throw new Error('local store migration refused the Outbox');
      }
    }

    const marker: MigrationMarker = {
      key,
      version,
      completedAt: Date.now(),
      records,
      outbox: outbox.length,
    };
    if (!(await target.commitChanges([{ store: LOCAL_STORE_META_STORE, put: marker }]))) {
      throw new Error('local store migration could not write its marker');
    }
    if (cleanup) await cleanupSource(source, recordStores, hasOutbox);
    return { migrated: true, records, outbox: outbox.length };
  }

  const marker: MigrationMarker = {
    key,
    version,
    completedAt: Date.now(),
    records: 0,
    outbox: 0,
  };
  if (!(await target.commitChanges([{ store: LOCAL_STORE_META_STORE, put: marker }]))) {
    throw new Error('local store migration could not write its marker');
  }
  return { migrated: true, records: 0, outbox: 0 };
}
