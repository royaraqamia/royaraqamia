import { GUEST_IDENTITY, type LocalIdentity } from './identity';
import { OUTBOX_STORE } from './outbox';
import { LOCAL_STORE_PRODUCTS } from './products';

/**
 * What a product's Local Store sends across the origin change (#2514).
 *
 * The default is the outbox and nothing else: a signed-in product's rows are a
 * mirror, the first read on the new origin hydrates them from the server, and
 * uploading the mirror would double a private dataset for no gain.
 *
 * A product joins `member` only when the server has no copy of the rows. The
 * composer drafts are the one such store today: an unsent sentence lives only on
 * the device, so losing it is losing the member's words.
 *
 * `never` is the binary half: a chat attachment is up to 25 MB and blogpress
 * media are images, so neither is worth an anonymous upload of tens of
 * megabytes. Those rows re-fetch or are re-sent, and the page says so.
 *
 * A guest crosses whole — there is no server copy to hydrate — minus `never`.
 * `meta` crosses with a guest because it is the guest's own device state; a
 * member's `meta` holds sync cursors, which a fresh origin must not inherit.
 */
export interface ProductMigrationPolicy {
  /** Stores that cross for a signed-in identity, besides the outbox. */
  readonly member: readonly string[];
}

/** Store names that never cross, whichever identity owns them. */
export const DEVICE_MIGRATION_NEVER: readonly string[] = ['media'];

/**
 * One row per product, checked against `LOCAL_STORE_PRODUCTS` by
 * `migration-policy.test.ts`: a product added to the registry without a
 * decision fails there rather than crossing by accident.
 */
export const DEVICE_MIGRATION_POLICY: Readonly<Record<string, ProductMigrationPolicy>> = {
  habitflow: { member: [] },
  spendtrack: { member: [] },
  linksnap: { member: [] },
  blogpress: { member: [] },
  quran: { member: [] },
  leads: { member: [] },
  chats: { member: [] },
  drafts: { member: ['drafts'] },
  notes: { member: [] },
  flashcards: { member: [] },
};

/** The product names the page will look for, in registry order. */
export function migrationProducts(): readonly string[] {
  return LOCAL_STORE_PRODUCTS.map((entry) => entry.product);
}

/**
 * The object stores to read for one product and identity. A store the policy
 * names but the database does not have is dropped by the caller (the database is
 * the truth), so a policy row can stay ahead of a rename without migrating
 * nothing.
 */
export function storesToMigrate(product: string, identity: LocalIdentity): readonly string[] {
  // A guest's database is read whole; this list is the member's only.
  if (identity === GUEST_IDENTITY) return [];
  const policy = DEVICE_MIGRATION_POLICY[product] ?? { member: [] };
  return [OUTBOX_STORE, ...policy.member].filter((name) => !DEVICE_MIGRATION_NEVER.includes(name));
}

/** Whether a whole database should be read (a guest) rather than named stores. */
export function migratesWholeDatabase(identity: LocalIdentity): boolean {
  return identity === GUEST_IDENTITY;
}
