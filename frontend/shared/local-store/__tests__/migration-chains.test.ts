import { describe, expect, it } from 'vitest';

import { DEVICE_MIGRATION_POLICY } from '@/frontend/shared/local-store/migration-policy';
import { DEVICE_MIGRATION_RESTORE_CHAINS } from '@/frontend/shared/local-store/migration-restore';

/** Every product the export policy knows must have a restore chain (#2514). */
describe('DEVICE_MIGRATION_RESTORE_CHAINS', () => {
  it('covers exactly the products the policy exports', () => {
    expect(Object.keys(DEVICE_MIGRATION_RESTORE_CHAINS).sort()).toEqual(
      Object.keys(DEVICE_MIGRATION_POLICY).sort()
    );
  });
});
