'use client';

import type { ReactNode } from 'react';

import { cn } from '@/frontend/shared/cn';
import { AssistantMark } from '@/frontend/ui/chats/assistant-mark';

/**
 * The assistant's first screen: one mark, the member's own state when there is
 * one, and nothing else.
 *
 * It draws only the line the server supplied (ADR-0229's 2026-12-03 amendment):
 * a screen with no member-specific line has no sentence at all rather than a
 * placeholder or a stock introduction. The draft and the empty thread draw this
 * same component.
 */
export function AssistantFirstScreen({
  lead,
  title,
  mark,
  className,
}: {
  /** A member-specific line, already resolved by the caller; absent when there is none. */
  lead?: string;
  /** The full-page thread names its conversation; the floating sheet has a header. */
  title?: string;
  /** The specialist's mark on a draft; the general assistant keeps the orb. */
  mark?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-assistant-first-screen
      className={cn('m-auto flex max-w-sm flex-col items-center gap-3 px-4 text-center', className)}
    >
      {mark ?? <AssistantMark className="size-12" glyphClassName="size-[52%]" />}
      {title ? <p className="text-sm font-bold text-foreground">{title}</p> : null}
      {lead ? <p className="text-xs leading-relaxed text-muted-foreground/80">{lead}</p> : null}
    </div>
  );
}
