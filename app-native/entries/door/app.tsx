'use client';

import { AppProviders } from '../../app-providers';
import { HomePageContent } from '@/frontend/ui/HomePageContent';

/**
 * The door's document (#2504, ADR-0146).
 *
 * The provider stack and the page are the site's own (`app/layout.tsx` and
 * `app/page.tsx`); the chrome around them is phase 6's. Phase 3 adds the ten
 * apps' own documents beside this one, and the door keeps drawing its tabs —
 * including `/linksnap`, which has no document of its own.
 */
export function DoorApp() {
  return (
    <AppProviders>
      <HomePageContent />
    </AppProviders>
  );
}
