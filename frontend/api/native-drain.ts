import { DRAINABLE_PRODUCTS } from '@/frontend/api/sync-products';
import { listExistingDatabases } from '@/frontend/shared/local-store/drain-entry';
import { drainOutboxes, type DrainOutcome } from '@/frontend/shared/local-store/drain-outbox';
import { errorMessage } from '@/frontend/shared/local-store/sync-transport';
import { nativeAuthRestore } from '@/frontend/shared/native-auth';

/**
 * The bundled origin's whole-outbox drain (#2509).
 *
 * Built as `capacitor-web/bundle-drain.js` by `scripts/build-native-drain.mjs`
 * and loaded by the bundled document after its session resolves, or in a
 * headless WebView by the shell. It is the same `DRAINABLE_PRODUCTS` registry,
 * the same `drainOutboxes` loop and the same sync transports the service worker
 * runs (ADR-0058) — only the credential differs: the site worker reads the
 * cookie jar, while this realm sends the shell's Bearer token through
 * `frontend/transport/http.ts`.
 *
 * Keeping this composition root in its own tiny bundle is deliberate: importing
 * it into every screen would pay for nine products' stores and transports on
 * every route, which the recorded asset budget cannot afford.
 */

export interface NativeDrainReport {
  outcomes: DrainOutcome[];
  replayed: number;
  pending: number;
  failed: number;
  error: string | null;
}

interface ShellDrainBridge {
  report?: (json: string) => void;
}

const REPORT_BRIDGE = 'RoyShellDrain';

function reportToShell(report: NativeDrainReport): void {
  const bridge = (globalThis as { RoyShellDrain?: ShellDrainBridge }).RoyShellDrain;
  if (typeof bridge?.report !== 'function') return;
  try {
    bridge.report(JSON.stringify(report));
  } catch {
    // The report is a signal, not the drain itself.
  }
}

let running: Promise<NativeDrainReport> | null = null;

export function runNativeDrain(): Promise<NativeDrainReport> {
  if (running) return running;
  running = (async (): Promise<NativeDrainReport> => {
    let restored;
    try {
      restored = await nativeAuthRestore();
    } catch (error) {
      return {
        outcomes: [],
        replayed: 0,
        pending: 0,
        failed: 0,
        error: errorMessage(error),
      };
    }

    if (!restored.ok) {
      return {
        outcomes: [],
        replayed: 0,
        pending: 0,
        failed: 0,
        error: restored.message ?? restored.reason ?? 'session unavailable',
      };
    }
    if (!restored.state.signedIn || !restored.state.userId) {
      return { outcomes: [], replayed: 0, pending: 0, failed: 0, error: null };
    }

    try {
      const outcomes = await drainOutboxes({
        session: { userId: restored.state.userId },
        products: DRAINABLE_PRODUCTS,
        existingDatabases: await listExistingDatabases(),
      });
      return {
        outcomes,
        replayed: outcomes.reduce((total, outcome) => total + outcome.replayed, 0),
        pending: outcomes.reduce((total, outcome) => total + outcome.pending, 0),
        failed: outcomes.reduce((total, outcome) => total + outcome.failed, 0),
        error: outcomes.find((outcome) => outcome.error)?.error ?? null,
      };
    } catch (error) {
      return {
        outcomes: [],
        replayed: 0,
        pending: 0,
        failed: 0,
        error: errorMessage(error),
      };
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

const api = { run: runNativeDrain };

(globalThis as { RoyBundleDrain?: typeof api }).RoyBundleDrain = api;

// The headless drain page has a shell bridge waiting for one report; the main
// document calls `run()` itself and has none.
if (typeof (globalThis as { RoyShellDrain?: ShellDrainBridge }).RoyShellDrain === 'object') {
  void runNativeDrain().then(reportToShell);
}

export { REPORT_BRIDGE };
