'use client';

import { FLASHCARDS_COPY as C } from './flashcards-copy';

/** How much of a capped field is written, in the composers' one meta slot. */
export function ComposerCounter({ count, max }: { count: number; max: number }) {
  return (
    <p data-slot="composer-meta" dir="ltr" className="text-end text-[11px] text-muted-foreground">
      {C.counter.replace('{count}', String(count)).replace('{max}', max.toLocaleString('en-US'))}
    </p>
  );
}

export function EditorSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={className ?? 'min-h-32 animate-pulse rounded-xl bg-muted/20'}
      aria-hidden="true"
    />
  );
}
