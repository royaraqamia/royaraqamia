import type { ReactNode } from 'react';

import { cn } from '@/frontend/shared/cn';

/**
 * The one chat surface: the full thread and the first-message draft wear the
 * same card frame, so a border, a corner radius or a shadow is drawn once.
 * The header and the footer keep their own edges — each fixes itself to the
 * surface while only the conversation between them scrolls (ADR-0242).
 */
export function ChatFrame({
  header,
  children,
  footer,
  className,
}: {
  header: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-visual="chat-frame"
      className={cn(
        'flex min-h-0 w-full flex-1 flex-col overflow-x-clip bg-card/60 sm:overflow-hidden sm:rounded-2xl sm:border sm:border-border/70 sm:shadow-xs',
        className
      )}
    >
      {header}
      {children}
      {footer}
    </div>
  );
}
