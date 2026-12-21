'use client';

import { Forward, X } from 'lucide-react';

import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';

import { CHAT_FORWARD_COPY as COPY } from './chat-forward-copy';

/** The composer's replacement while messages are selected for forwarding. */
export function ChatSelectionBar({
  count,
  onForward,
  onCancel,
}: {
  count: number;
  onForward: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label={COPY.forwardSelectionTitle.replace('{count}', String(count))}
      className="flex shrink-0 items-center justify-between gap-3 border-t border-border/40 bg-card px-3 py-3"
    >
      <button
        type="button"
        onClick={onCancel}
        aria-label={COPY.forwardCancel}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <X size={18} aria-hidden="true" />
      </button>
      <p className="min-w-0 flex-1 truncate text-center text-sm font-bold text-foreground">
        {COPY.forwardSelectionTitle.replace('{count}', String(count))}
      </p>
      <HeroCtaButton
        type="button"
        onClick={onForward}
        disabled={count === 0}
        className="h-10 max-sm:h-10 sm:h-10 shrink-0 gap-1.5 px-4 max-sm:px-4 sm:px-4 text-xs max-sm:text-xs sm:text-xs"
      >
        <Forward size={14} aria-hidden="true" />
        {COPY.forwardActionCount.replace('{count}', String(count))}
      </HeroCtaButton>
    </div>
  );
}
