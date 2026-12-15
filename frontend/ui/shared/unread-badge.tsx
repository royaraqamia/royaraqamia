import type { HTMLAttributes } from 'react';

import { cn } from '@/frontend/shared/cn';

interface UnreadBadgeProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  /** The raw count; the badge paints it, capped at `99+`. */
  count: number;
}

/**
 * The shell's unread-count pill, shared by the notification bell and the bottom
 * bar's Chats tab (#2548).
 *
 * Both badges used to copy the same `bg-rose-500 … text-white` pair, which
 * painted 10px bold white on #ff2357 at 3.73:1 — below WCAG 1.4.3's 4.5:1 for
 * normal text. The pair now comes from the declared `--unread-badge` /
 * `--unread-badge-foreground` tokens, checked in both palettes by
 * `check:tokens` and measured on the rendered badges by
 * `e2e/chrome-unread-badge-contrast.spec.ts`. Position belongs to the caller.
 */
export function UnreadBadge({ count, className, ...props }: UnreadBadgeProps) {
  return (
    <span
      {...props}
      data-unread-badge=""
      className={cn(
        'flex min-w-4.5 items-center justify-center rounded-full bg-unread-badge px-1 text-[10px] font-bold leading-none text-unread-badge-foreground shadow-xs shadow-unread-badge/40 ring-2 ring-background',
        className
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}
