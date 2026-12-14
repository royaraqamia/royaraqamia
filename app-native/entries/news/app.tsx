'use client';

import { AppProviders } from '../../app-providers';
import { NewsSurface } from '@/frontend/ui/news/news-surface';

/** `/news`: the site's page frame and the digest it draws (app/news/page.tsx). */
export function NewsDocument() {
  return (
    <AppProviders>
      <div className="relative flex min-h-[var(--roy-page-height)] flex-col bg-background font-sans text-foreground antialiased selection:bg-primary/20 selection:text-primary">
        <main id="main-content" dir="rtl" className="flex-1 pt-10 pb-28 md:pb-32">
          <div className="mx-auto max-w-4xl px-4">
            <NewsSurface />
          </div>
        </main>
      </div>
    </AppProviders>
  );
}
