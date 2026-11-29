import type { ReactNode } from 'react';
import { Unplug } from 'lucide-react';

/**
 * The one shape an empty or unresolvable state draws (#2030).
 *
 * The store tab used to keep this locally and the connection detail drew a
 * different card for the same kind of absence — so the detail lost the action
 * its siblings kept. Keeping title, body and action in one component makes the
 * action part of the card rather than something each caller remembers to add.
 * `action` is optional only for the catalogue's two neutral empty states; a
 * state that leaves the member nowhere to go should pass one.
 */
export function EmptyCard({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-border/50 bg-card/60 p-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-border/40 bg-muted/60 text-muted-foreground/80 shadow-inner">
        <Unplug aria-hidden="true" size={22} />
      </div>
      <p className="text-base font-bold text-foreground">{title}</p>
      {body && <p className="max-sm:text-xs text-muted-foreground sm:text-sm">{body}</p>}
      {action}
    </div>
  );
}
