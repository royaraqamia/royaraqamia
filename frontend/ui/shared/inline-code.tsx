import type { ComponentPropsWithoutRef } from 'react';

import { cn } from '@/frontend/shared/cn';

type InlineCodeProps = Omit<ComponentPropsWithoutRef<'code'>, 'dir'>;

/**
 * One technical literal — a path, filename or flag — drawn left to right inside
 * Arabic prose (#2736).
 *
 * A bare `<code>` inherits the paragraph's `dir="rtl"`, so neutral characters
 * such as the leading `~/` of `~/.codex/config.toml` resolve to the paragraph
 * direction and paint to the right of the Latin filename. Isolating the run
 * (`dir="ltr"`, `unicode-bidi: isolate`) keeps its characters in order and
 * leaves the surrounding sentence untouched. The mono typography lives here so
 * no surface retypes the recipe and loses the isolation again.
 */
export function InlineCode({ className, style, ...rest }: InlineCodeProps) {
  return (
    <code
      dir="ltr"
      style={{ unicodeBidi: 'isolate', ...style }}
      className={cn('font-mono', className)}
      {...rest}
    />
  );
}
