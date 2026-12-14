'use client';

import { createRoot } from 'react-dom/client';

import { APPEARANCE_BOOTSTRAP } from '@/frontend/state/appearance';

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
  // The layout runs this same string in a `<script>` (ADR-0239); evaluating it
  // here keeps one spelling of the appearance rule instead of a second copy for
  // the app target. It is a module constant, never input.
  // eslint-disable-next-line no-new-func -- a constant, not injected input
  new Function(APPEARANCE_BOOTSTRAP)();

  const container = document.getElementById('root');
  if (!container) return;

  // No `StrictMode`: the documents warm chunks and open stores, and the phone
  // pass measures a single launch, not a double-invoked one.
  createRoot(container).render(node);

  const recorded = typeof patterns === 'string' ? [patterns] : patterns;
  const record = () => {
    for (const pattern of recorded) recordRouteState(pattern, 'painted');
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(record);
  else record();
}
