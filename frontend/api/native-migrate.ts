import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { nativeAuthRestore } from '@/frontend/shared/native-auth';
import {
  deviceMigrationBridge,
  parseDeviceMigrationEntries,
  type DeviceMigrationEntry,
} from '@/frontend/shared/local-store/migration-bridge';
import {
  runDeviceMigration,
  type DeviceMigrationRunResult,
} from '@/frontend/shared/local-store/migration-runner';
import { request } from '@/frontend/transport/http';

/**
 * The bundled origin's restore script (#2514, ADR-0283).
 *
 * Built as `capacitor-web/bundle-migrate.js` by `scripts/build-native-migrate.mjs`
 * and loaded by the bundled document before its first render when the shell has
 * a migration waiting. It is a separate script for the same reason the outbox
 * drain is: pulling in all ten products' schema chains on every screen would
 * blow the recorded asset budget, while this runs once per upgraded device.
 *
 * After the restore is confirmed, the page navigates to the old origin's
 * `?done=<ids>` cleanup page; that page deletes the old copy only because the
 * server already answered `consumed: true`.
 */

export interface NativeMigrationResult extends DeviceMigrationRunResult {
  navigating: boolean;
}

let running: Promise<NativeMigrationResult | null> | null = null;

async function runOnce(): Promise<NativeMigrationResult | null> {
  const bridge = deviceMigrationBridge();
  if (!bridge?.pending) return null;

  let entries: DeviceMigrationEntry[];
  try {
    entries = parseDeviceMigrationEntries(bridge.pending());
  } catch {
    return null;
  }
  if (entries.length === 0) return null;

  // The member's copy is readable only with the Bearer token the native session
  // holds (#2509). Restoring the session first is what makes a proven identity
  // readable before the provider stack mounts; a failure here still lets the
  // guest copy proceed and leaves an unproven member copy for a later sign-in.
  try {
    await nativeAuthRestore();
  } catch {
    // The server refuses an unproven member row; the guest copy is still safe.
  }

  const result = await runDeviceMigration({
    entries,
    request: (path, options) => request(path, options),
    factory: globalThis.indexedDB,
  });

  bridge.restoreResult?.(
    JSON.stringify({
      confirmed: result.confirmed,
      outcomes: result.outcomes,
      restored: result.restored,
      error: result.error,
    })
  );

  let navigating = false;
  if (result.confirmed.length > 0 && typeof location !== 'undefined') {
    const done = result.confirmed.map((id) => encodeURIComponent(id)).join(',');
    navigating = true;
    location.replace(`${getCanonicalOrigin()}/migrate?done=${done}&handoff=1`);
  }

  return { ...result, navigating };
}

export function runNativeMigration(): Promise<NativeMigrationResult | null> {
  if (running) return running;
  running = runOnce().finally(() => {
    running = null;
  });
  return running;
}

const api = { run: runNativeMigration };

(globalThis as { RoyBundleMigrate?: typeof api }).RoyBundleMigrate = api;
