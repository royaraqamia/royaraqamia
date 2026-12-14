'use client';

import { cn } from '@/frontend/shared/cn';

/**
 * The page frame the reading and tool routes share (#2505).
 *
 * This is `app/quran/layout.tsx`, `app/athkar/layout.tsx` and
 * `app/scan/layout.tsx`'s wrapper: the shell's background, the page's own `<main>`
 * landmark, and the padding the chrome will sit around once phase 6 adds it.
 * `className` is where a route puts what its layout put on the wrapper — the
 * Quran's faces, for the three reading documents.
 */
export function PlainFrame({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-h-dvh flex-col bg-background text-foreground', className)}>
      <main id="main-content" className="flex-1 pt-6">
        {children}
      </main>
    </div>
  );
}
