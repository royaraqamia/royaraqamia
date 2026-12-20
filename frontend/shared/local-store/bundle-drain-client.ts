/**
 * The bundled document's outbox drain trigger (#2509).
 *
 * The product surfaces already flush their own queue while a screen is open,
 * through the same sync engine the service worker uses. What a cold document
 * needs on top is one pass over every Local Store the bundle owns: a write
 * queued offline, the process killed and the radio restored is still in
 * IndexedDB when the app opens again.
 *
 * `bundle-drain.js` is built beside the documents by `native-build` and is
 * loaded only when this trigger runs, so the product composition root
 * (`frontend/api/sync-products.ts`) never enters a screen's chunk. It shares
 * the page's origin, IndexedDB and `RoyShellAuth` bridge.
 *
 * A shell with the unified encrypted Local Store drains those queues natively
 * through WorkManager (`EncryptedProductOutbox`), so this legacy IndexedDB path
 * is kept only for older shells without the bridge.
 */

import { isBundledRuntime } from '@/frontend/shared/native-auth';

interface BundleDrainGlobal {
  run?: () => Promise<unknown>;
}

const SCRIPT_PATH = '/bundle-drain.js';
let scriptPromise: Promise<void> | null = null;
let running: Promise<unknown> | null = null;

function bundleDrainGlobal(): BundleDrainGlobal | undefined {
  return (globalThis as { RoyBundleDrain?: BundleDrainGlobal }).RoyBundleDrain;
}

function loadDrainScript(): Promise<void> {
  if (bundleDrainGlobal()?.run) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('no document to load the bundle drain'));
      return;
    }
    const script = document.createElement('script');
    script.src = SCRIPT_PATH;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error('bundle-drain.js did not load'));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

/**
 * Runs one drain across every product's Outbox from the bundle origin.
 * Returns null outside the bundled shell or when no auth bridge is present;
 * the caller never waits on this for a paint.
 */
export function runBundleOutboxDrain(): Promise<unknown> | null {
  const authBridge = (globalThis as { RoyShellAuth?: unknown }).RoyShellAuth;
  if (!isBundledRuntime() || typeof authBridge !== 'object' || authBridge === null) {
    return null;
  }
  const localStore = (globalThis as { RoyShellLocalStore?: { call?: unknown } }).RoyShellLocalStore;
  if (
    typeof localStore === 'object' &&
    localStore !== null &&
    typeof localStore.call === 'function'
  ) {
    return null;
  }
  if (running) return running;

  running = loadDrainScript()
    .then(() => {
      const drain = bundleDrainGlobal();
      return drain?.run ? drain.run() : null;
    })
    .catch(() => null)
    .finally(() => {
      running = null;
    });
  return running;
}
