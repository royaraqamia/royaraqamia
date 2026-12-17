'use client';

import { createRoot } from 'react-dom/client';

import {
  applyAppearance,
  readAppearance,
  resolveAppearance,
  systemPrefersDark,
} from '@/frontend/state/appearance';

import { GUEST_IDENTITY, readPersistedIdentity } from '@/frontend/shared/local-store/identity';
import { primeBootPayload } from '@/frontend/state/cached-read/boot-payload';
import { runBundleDeviceMigration } from '@/frontend/shared/local-store/bundle-migrate-client';
import {
  legacyReadCachePurgeNeeded,
  runLegacyReadCachePurge,
} from '@/frontend/state/cached-read/legacy-purge';
import { recordRouteState } from './route-state';

/**
 * The visible status a bundled document paints while one-time device work runs.
 * Without it the root stays empty during the pull and the cleanup hand-off,
 * which reads as a blank app on the phone.
 */
function showBootStatus(container: HTMLElement, heading: string, body: string): void {
  container.replaceChildren();
  const main = document.createElement('main');
  main.setAttribute('role', 'status');
  main.setAttribute('aria-live', 'polite');
  main.dir = 'rtl';
  main.style.minHeight = '100dvh';
  main.style.display = 'flex';
  main.style.flexDirection = 'column';
  main.style.alignItems = 'center';
  main.style.justifyContent = 'center';
  main.style.gap = '10px';
  main.style.padding = '24px';
  main.style.textAlign = 'center';
  main.style.backgroundColor = 'var(--background, #121216)';
  main.style.color = 'var(--foreground, #e2e8f0)';
  main.style.fontFamily = 'var(--font-arabic, system-ui, sans-serif)';

  const title = document.createElement('p');
  title.textContent = heading;
  title.style.margin = '0';
  title.style.fontSize = '18px';
  title.style.fontWeight = '700';

  const paragraph = document.createElement('p');
  paragraph.textContent = body;
  paragraph.style.margin = '0';
  paragraph.style.fontSize = '14px';
  paragraph.style.lineHeight = '1.8';
  paragraph.style.opacity = '0.8';

  main.append(title, paragraph);
  container.append(main);
}

/** The visible migrating status kept for the origin migration's hand-off (#2514). */
function showMigrationStatus(container: HTMLElement): void {
  showBootStatus(
    container,
    'نقل بيانات الجهاز',
    'جاري نقل بياناتك إلى التَّطبيق. يُرجى إبقاء التَّطبيق مفتوحًا حتَّى يكتمل النَّقل.'
  );
}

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

  const draw = () => {
    container.replaceChildren();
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

  // #2609: a bridge-capable bundled shell asks the native sealed store for
  // the current identity's bounded first-paint payload before the root mounts,
  // so sensitive rows paint from the same React components with no skeleton.
  // The web and older shells keep the synchronous boot below unchanged.
  const boot = () => {
    const priming = primeBootPayload(readPersistedIdentity() ?? GUEST_IDENTITY);
    if (priming) void priming.finally(draw);
    else draw();
  };

  // #2514: a device upgraded from the old origin has one restore waiting. Let
  // it write the Local Store before the first screen opens any product
  // database; when it navigates on to the old origin's cleanup, this document
  // is leaving and must not paint.
  const migration = runBundleDeviceMigration();
  if (migration) {
    showMigrationStatus(container);
    void migration.then((navigating) => {
      if (!navigating) boot();
    });
    return;
  }

  // #2584: the first launch of a bridge-capable bundle removes the legacy
  // plaintext read-cache databases before any screen opens the durable tier.
  // Its state lives in the shell, so a failed or blocked purge retries here.
  if (legacyReadCachePurgeNeeded()) {
    showBootStatus(
      container,
      'تجهيز بيانات التَّطبيق',
      'جاري حذف النُّسخ القديمة من ذاكرة القراءة. يُرجى الانتظار…'
    );
    void runLegacyReadCachePurge()
      .catch(() => undefined)
      .then(() => boot());
    return;
  }
  boot();
}
