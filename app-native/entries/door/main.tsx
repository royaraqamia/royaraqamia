// The shell's stylesheet and the door's own, in the order the site loads them:
// `global.css` is `app/layout.tsx`'s, `landing.css` is `app/page.tsx`'s. Each
// standalone route brings its own route stylesheet the same way (#2505).
import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/landing.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { DoorApp } from './app';

/**
 * The app target's door (#2504, ADR-0146): `/`, the member's apps as a strip.
 *
 * The address is adopted before the first render so a door opened from a link
 * (or a document path) reads as the route the site serves (`../../route.ts`).
 * The tab the address names is recorded too: `/linksnap` is a tab of this
 * document, not a document of its own, and the diagnostics screen counts routes,
 * not files (#2505).
 */
const route = adoptRoute();
const query = new URLSearchParams(route.search);
const tab = query.get('tab');

mountDocument(
  <DoorApp />,
  tab !== null && tab.startsWith('/') && !tab.startsWith('//') ? ['/', tab] : '/'
);
