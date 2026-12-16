import type { LocalIdentity } from './identity';
import { identityDatabases } from './migration-export';

/**
 * Deletes one identity's Local Store databases at the old origin (#2514,
 * ADR-0283).
 *
 * Only the page calls this, and only after the server says the bundle pulled
 * (`/api/device/migration/confirm` answered `consumed: true`). Until then the
 * old copy is the rollback's safety net; after it, the copy is redundant and
 * keeping it would leave a second, stale dataset behind a WebView nobody
 * opens.
 *
 * The names come from the same enumeration the export uses, so this can never
 * delete a database the migration did not read. `onblocked` is an error rather
 * than a wait: another tab at this origin has a connection open, and a page
 * that silently waited would look finished while the data was still there.
 *
 * The pre-bundle plaintext read cache (`readcache__<identity>`) is not a Local
 * Store database and is never imported, but it is plaintext at rest and no
 * newer document opens it at this origin. The same cleanup deletes it with the
 * identity (ADR-0285, #2584).
 */

function deleteDatabase(factory: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error(`database ${name} is open in another tab or window`));
  });
}

type DatabaseEnumerator = IDBFactory & {
  databases?: () => Promise<Array<{ name?: string }>>;
};

async function allDatabaseNames(factory: IDBFactory): Promise<string[]> {
  const enumerator = factory as DatabaseEnumerator;
  if (typeof enumerator.databases !== 'function') return [];
  const rows = await enumerator.databases.call(factory);
  return rows.map((row) => row.name).filter((name): name is string => typeof name === 'string');
}

function readCacheName(identity: LocalIdentity): string {
  return `readcache__${identity}`;
}

/** Deletes every plaintext read-cache database left at the old origin. */
export async function deleteLegacyReadCacheData(
  options: { factory?: IDBFactory; identity?: LocalIdentity } = {}
): Promise<number> {
  const { factory = indexedDB, identity } = options;
  const names = (await allDatabaseNames(factory)).filter((name) => {
    if (!name.startsWith('readcache__')) return false;
    return identity === undefined || name === readCacheName(identity);
  });
  for (const name of names) await deleteDatabase(factory, name);
  return names.length;
}

/** Deletes every Local Store database the given identity owns; returns how many. */
export async function deleteIdentityData(options: {
  identity: LocalIdentity;
  factory?: IDBFactory;
}): Promise<number> {
  const { identity, factory = indexedDB } = options;
  const names = await identityDatabases(factory, identity);
  const cacheName = readCacheName(identity);
  const legacyCaches = (await allDatabaseNames(factory)).filter((name) => name === cacheName);

  for (const name of names) await deleteDatabase(factory, name);
  for (const name of legacyCaches) await deleteDatabase(factory, name);

  return names.length + legacyCaches.length;
}
