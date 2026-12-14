'use client';

import { AppProviders } from '../../app-providers';
import { RatesSurface } from '@/frontend/ui/rates/rates-surface';

/**
 * `/rates`: the site's page frame, and the surface with no board prop.
 *
 * The route loader answers the website (app/rates/page.tsx); the app target has
 * no server, so the surface owns the read — last snapshot first, the live board
 * behind it, the timestamp on both (rates-surface.tsx, issue #2505).
 */
export function RatesDocument() {
  return (
    <AppProviders>
      <div className="relative flex min-h-[var(--roy-page-height)] flex-col bg-background font-sans text-foreground antialiased selection:bg-primary/20 selection:text-primary">
        <main id="main-content" dir="rtl" className="flex-1 pt-6 pb-28 md:pb-32">
          <RatesSurface />
        </main>
      </div>
    </AppProviders>
  );
}
