import { createRoot } from 'react-dom/client';

// The shell's stylesheet and the door's own, in the order the site loads them:
// `global.css` is `app/layout.tsx`'s, `landing.css` is `app/page.tsx`'s. Each
// surface brings its route's stylesheet with it (#2504).
import './fonts.css';
import '@/app/global.css';
import '@/app/landing.css';

import { APPEARANCE_BOOTSTRAP } from '@/frontend/state/appearance';

import { DoorApp } from './app';

/**
 * The app target's door (#2504, ADR-0146): `/`, the member's apps as a strip.
 *
 * The appearance the member stored is painted before the first frame, exactly
 * as the site does it (ADR-0239) — a light theme must not flash dark on a cold
 * start. No `StrictMode`: the door's effects warm chunks and open stores, and the
 * phone pass measures a single launch, not a double-invoked one.
 */
// The layout runs this same string in a `<script>` (ADR-0239); evaluating it here
// keeps one spelling of the appearance rule instead of a second copy for the app
// target. It is a module constant, never input.
// eslint-disable-next-line no-new-func -- a constant, not injected input
new Function(APPEARANCE_BOOTSTRAP)();

const container = document.getElementById('root');
if (container) createRoot(container).render(<DoorApp />);
