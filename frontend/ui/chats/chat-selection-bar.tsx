'use client';

import { Forward, X } from 'lucide-react';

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
      <button
        type="button"
        onClick={onForward}
        disabled={count === 0}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Forward size={14} aria-hidden="true" />
        {COPY.forwardActionCount.replace('{count}', String(count))}
      </button>
    </div>
  );
}
