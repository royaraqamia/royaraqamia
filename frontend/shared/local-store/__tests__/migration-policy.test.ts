import { describe, expect, it } from 'vitest';

import { GUEST_IDENTITY, userIdentity } from '@/frontend/shared/local-store/identity';
import {
  DEVICE_MIGRATION_NEVER,
  DEVICE_MIGRATION_POLICY,
  migratesWholeDatabase,
  storesToMigrate,
} from '@/frontend/shared/local-store/migration-policy';
import { LOCAL_STORE_PRODUCTS } from '@/frontend/shared/local-store/products';

/**
 * #2514: the migration reads whatever the policy names, and an unlisted product
 * would cross by accident or not at all. The registry is the list of products;
 * this test is what keeps the two in step, in the shape #1912 established for
 * the roots.
 */
describe('the device migration policy', () => {
  it('has one row per registered product, and no row for a product that does not exist', () => {
    const products = LOCAL_STORE_PRODUCTS.map((entry) => entry.product).sort();

    expect(Object.keys(DEVICE_MIGRATION_POLICY).sort()).toEqual(products);
  });

  it('carries the outbox of every signed-in product', () => {
    for (const product of Object.keys(DEVICE_MIGRATION_POLICY)) {
      expect(storesToMigrate(product, userIdentity('u-1'))).toContain('outbox');
    }
  });

  it('reads a guest whole and a member only by policy', () => {
    expect(migratesWholeDatabase(GUEST_IDENTITY)).toBe(true);
    expect(migratesWholeDatabase(userIdentity('u-1'))).toBe(false);
    expect(storesToMigrate('habitflow', GUEST_IDENTITY)).toEqual([]);
    expect(storesToMigrate('habitflow', userIdentity('u-1'))).toEqual(['outbox']);
    expect(storesToMigrate('drafts', userIdentity('u-1'))).toEqual(['outbox', 'drafts']);
  });

  it('never carries a binary store, whichever identity owns it', () => {
    for (const store of DEVICE_MIGRATION_NEVER) {
      for (const product of Object.keys(DEVICE_MIGRATION_POLICY)) {
        expect(storesToMigrate(product, userIdentity('u-1'))).not.toContain(store);
      }
    }
  });
});
