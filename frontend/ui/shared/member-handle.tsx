import type { ComponentPropsWithoutRef } from 'react';

import { cn } from '@/frontend/shared/cn';

type MemberHandleProps = {
  /** The member's username, without the leading `@`. */
  username: string;
  /** The element the row's typography asks for; the handle is a span by default. */
  as?: 'span' | 'p' | 'div';
  className?: string;
  /** The visual gate's named box on surfaces that measure the handle row. */
  'data-visual'?: string;
} & Omit<ComponentPropsWithoutRef<'span'>, 'as' | 'children' | 'className' | 'dir'>;

/**
 * One member's `@handle`, drawn as a single left-to-right token (#2700).
 *
 * On an RTL page a bare `@{username}` inherits `dir="rtl"`, and the neutral
 * `@` lands at the visual right edge, so every handle reads `username@`.
 * Isolating the run (`dir="ltr"`, `unicode-bidi: isolate`) keeps both the
 * character order and the surrounding paragraph untouched, while `text-end`
 * puts it under the start of the member's name. The handle typography and
 * truncation live here so no surface retypes the recipe and loses it again.
 */
export function MemberHandle({
  username,
  as: Tag = 'span',
  className,
  style,
  ...rest
}: MemberHandleProps) {
  return (
    <Tag
      dir="ltr"
      style={{ unicodeBidi: 'isolate', ...style }}
      className={cn('block truncate text-end text-xs text-muted-foreground/70', className)}
      {...rest}
    >
      @{username}
    </Tag>
  );
}
