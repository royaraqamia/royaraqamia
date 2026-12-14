/**
 * The bundled document's origin-migration trigger (#2514, ADR-0283).
 *
 * `document.tsx` asks this before mounting the first screen: if the shell has a
 * migration waiting, the document waits while `bundle-migrate.js` pulls and
 * restores the old origin's rows, so no product opens a Local Store before the
 * restored records land. A device with no migration pays one synchronous bridge
 * read and renders immediately.
 *
 * The script is built by `native-build` beside the documents, like the outbox
 * drain, so the ten product schema chains stay out of every screen's chunk.
 */

import { isBundledRuntime } from '@/frontend/shared/native-auth';
import {
  deviceMigrationBridge,
  parseDeviceMigrationEntries,
} from '@/frontend/shared/local-store/migration-bridge';

interface BundleMigrationGlobal {
  run?: () => Promise<{ navigating?: boolean } | null | undefined>;
}

const SCRIPT_PATH = '/bundle-migrate.js';
let scriptPromise: Promise<void> | null = null;
let running: Promise<boolean> | null = null;

function bundleMigrationGlobal(): BundleMigrationGlobal | undefined {
  return (globalThis as { RoyBundleMigrate?: BundleMigrationGlobal }).RoyBundleMigrate;
}

/** Whether the shell has pending restore ids for this boot. */
export function hasPendingDeviceMigration(): boolean {
  if (!isBundledRuntime()) return false;
  const bridge = deviceMigrationBridge();
  if (!bridge?.pending) return false;
  try {
    return parseDeviceMigrationEntries(bridge.pending()).length > 0;
  } catch {
    return false;
  }
}

function loadMigrationScript(): Promise<void> {
  if (bundleMigrationGlobal()?.run) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('no document to load the bundle migration'));
      return;
    }
    const script = document.createElement('script');
    script.src = SCRIPT_PATH;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error('bundle-migrate.js did not load'));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

/**
 * Runs the pending restore. Resolves true when the page navigated on to the
 * old origin's cleanup, so the caller must not mount the screen.
 */
export function runBundleDeviceMigration(): Promise<boolean> | null {
  if (!hasPendingDeviceMigration()) return null;
  if (running) return running;

  running = loadMigrationScript()
    .then(async () => {
      const migration = bundleMigrationGlobal();
      const result = migration?.run ? await migration.run() : null;
      return result?.navigating === true;
    })
    .catch(() => false)
    .finally(() => {
      running = null;
    });
  return running;
}
