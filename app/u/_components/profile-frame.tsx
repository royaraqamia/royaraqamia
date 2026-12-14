'use client';

import type { ReactNode } from 'react';

/**
 * The member surface's frame, shared by `app/u/layout.tsx` and the app target's
 * three profile documents (#2506).
 *
 * The page layout owns it on the web; the app target has no layout route, so the
 * same wrapper has to be mounted by the document.
 */
export function ProfileFrame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh text-foreground flex flex-col">
      <main id="main-content" className="flex-1 container mx-auto px-4 sm:px-6 pt-6 pb-10 sm:pb-14">
        {children}
      </main>
    </div>
  );
}
