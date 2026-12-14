'use client';

import { createRoot } from 'react-dom/client';

import {
  applyAppearance,
  readAppearance,
  resolveAppearance,
  systemPrefersDark,
} from '@/frontend/state/appearance';

import { runBundleDeviceMigration } from '@/frontend/shared/local-store/bundle-migrate-client';
import { recordRouteState } from './route-state';

/**
 * What every bundled document does before it draws (#2505).
 *
 * The appearance the member stored is painted before the first frame, exactly as
 * the site does it (ADR-0239): a light theme must not flash dark on a cold
 * start. The string is a layout constant, never input.
 *
 * The route state is recorded after the frame it describes — the diagnostics
 * screen answers "did this route paint?" per pattern, and a document that
 * mounted is a route that painted. `requestAnimationFrame` is what makes the
 * record follow the paint instead of delaying it.
 */
export function mountDocument(node: React.ReactNode, patterns: string | readonly string[]): void {
  // The layout runs the same rule in an inline `<script>` before the body
  // exists (ADR-0239). The bundle's CSP forbids `unsafe-eval`, so this applies
  // the exported functions rather than evaluating that script string; the same
  // keys and the same writer keep the appearance identical (#2507).
  try {
    const storage = typeof window === 'undefined' ? null : window.localStorage;
    applyAppearance(resolveAppearance(readAppearance(storage), systemPrefersDark()));
  } catch {
    // A refused storage keeps the document's dark default.
  }

  const container = document.getElementById('root');
  if (!container) return;

  const boot = () => {
    // No `StrictMode`: the documents warm chunks and open stores, and the phone
    // pass measures a single launch, not a double-invoked one.
    createRoot(container).render(node);

    const recorded = typeof patterns === 'string' ? [patterns] : patterns;
    const notifyReady = (attempt = 0): void => {
      // The shell confirms a newly activated bundle only after the document has
      // painted a frame (#2511). A bundle that never gets here reverts on the
      // next launch to the previous bundle, never to the live origin. The shell
      // installs its bridge during onCreate, so retry briefly if the first frame
      // beat it.
      try {
        const bridge = (globalThis as { RoyShellPerf?: { documentReady?: () => void } })
          .RoyShellPerf;
        if (typeof bridge?.documentReady === 'function') {
          bridge.documentReady();
          return;
        }
      } catch {
        // Confirmation is the shell's bookkeeping; a missing bridge is not an error.
        return;
      }
      if (attempt < 50 && typeof setTimeout === 'function') {
        setTimeout(() => notifyReady(attempt + 1), 100);
      }
    };
    const record = () => {
      for (const pattern of recorded) recordRouteState(pattern, 'painted');
      notifyReady();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(record);
    else record();
  };

  // #2514: a device upgraded from the old origin has one restore waiting. Let
  // it write the Local Store before the first screen opens any product
  // database; when it navigates on to the old origin's cleanup, this document
  // is leaving and must not paint.
  const migration = runBundleDeviceMigration();
  if (migration) {
    void migration.then((navigating) => {
      if (!navigating) boot();
    });
    return;
  }
  boot();
}
