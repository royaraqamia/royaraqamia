'use client';

/**
 * The community surface's frame, shared by `app/community/layout.tsx` and the
 * app target's three community documents (#2506).
 *
 * The page layout owns it on the web; the app target has no layout route, so the
 * same wrapper has to be mounted by the document. Naming it once is what keeps
 * the two renderings the same screen.
 */
export function CommunityFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[var(--roy-page-height)] text-foreground flex flex-col">
      <main id="main-content" className="flex-1 container mx-auto px-4 sm:px-6 pt-6 pb-10 sm:pb-14">
        {children}
      </main>
    </div>
  );
}
