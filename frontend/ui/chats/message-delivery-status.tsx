'use client';

import { Check, CircleAlert, Clock } from 'lucide-react';

import type { ChatMessageState } from '@/frontend/api/chats/local-store';
import { cn } from '@/frontend/shared/cn';
import { CHAT_THREAD_COPY } from './chat-thread-copy';

/** The icon-only sending state's accessible name, kept out of the heavier card module. */
const SENDING_LABEL = 'جاري الإرسال';

/**
 * The member's own delivery state, as one small mark in the bubble's corner:
 * a clock while the queue owes the row, a check after the server accepted it,
 * and a tappable alert for a refusal. Only own bubbles pass this component.
 */
export function MessageDeliveryStatus({
  state,
  onRetry,
  className,
}: {
  state?: ChatMessageState;
  onRetry?: () => void;
  className?: string;
}) {
  const placement = cn(
    'absolute bottom-1 end-1.5 inline-flex size-3.5 items-center justify-center rounded-full',
    className
  );

  if (!state) {
    return (
      <span
        aria-hidden="true"
        data-message-status="sent"
        className={cn(placement, 'text-selected-foreground/75')}
      >
        <Check size={12} strokeWidth={2.5} />
      </span>
    );
  }

  if (state.status === 'queued') {
    return (
      <span
        role="status"
        aria-label={SENDING_LABEL}
        title={SENDING_LABEL}
        data-message-status="sending"
        className={cn(placement, 'text-selected-foreground/80')}
      >
        <Clock size={12} className="animate-pulse motion-reduce:animate-none" />
      </span>
    );
  }

  const reason = state.error ?? CHAT_THREAD_COPY.sendFailed;
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onRetry?.();
      }}
      aria-label={`${reason} · ${CHAT_THREAD_COPY.retry}`}
      title={reason}
      data-message-status="failed"
      className={cn(
        placement,
        'text-rose-100 transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
      )}
    >
      <CircleAlert size={12} />
    </button>
  );
}
