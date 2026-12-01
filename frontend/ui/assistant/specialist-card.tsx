import Link from 'next/link';
import { ArrowUpLeft, Loader2, Plug } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import {
  TEAM_GITHUB_APP_ID,
  teamRequiresAppSentence,
  type TeamSpecialist,
} from '@/shared/contracts/team';

import { ASSISTANT_HOME_COPY as COPY } from './assistant-home-copy';

/**
 * One hireable specialist (team spec surface 1, #2012).
 *
 * The card is one control: a button that starts a thread, or a link to the
 * marketplace when a tool it needs has no connected app. Its accessible name
 * carries the specialist's Arabic name and its `acts`/`advises` state, because
 * the badge alone is colour and a word the screen reader should not have to
 * find separately. A card at the cap is disabled and described by the cap
 * sentence the hub draws above the live rows — a disabled control always has a
 * reason on screen.
 */
export function SpecialistCard({
  entry,
  starting,
  capReached,
  capId,
  onStart,
}: {
  entry: TeamSpecialist;
  starting: boolean;
  capReached: boolean;
  /** The id of the sentence that explains a disabled card. */
  capId?: string;
  onStart: (entry: TeamSpecialist, trigger: HTMLButtonElement) => void;
}) {
  const scopeLabel = entry.scope === 'acts' ? COPY.actsBadge : COPY.advisesBadge;
  const missingApps = entry.requiredApps.filter((app) => !app.connected);
  const needsApp = missingApps.length > 0;
  const missingNames = missingApps.map((app) => app.name).join('، ');
  const requireApp = teamRequiresAppSentence(missingNames);
  const actionName = `${entry.nameAr} — ${scopeLabel}`;
  // The GitHub App flow is its own door (ADR-0219): a coding entry's missing
  // connection is repaired on `/coding`, where the installation button lives,
  // and every other required app opens the marketplace.
  const connectHref = missingApps.some((app) => app.id === TEAM_GITHUB_APP_ID)
    ? '/coding'
    : '/mcp/apps';

  const content = (
    <>
      <SpecialistMark variant={entry.markVariant} name={entry.nameAr} className="size-11" />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-bold text-foreground sm:text-base">
            {entry.nameAr}
          </span>
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 text-[11px] font-bold',
              entry.scope === 'acts'
                ? 'border-primary/30 bg-primary/10 text-primary'
                : 'border-border/60 bg-muted/50 text-muted-foreground'
            )}
          >
            {scopeLabel}
          </span>
        </span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{entry.roleAr}</span>
        {needsApp && (
          <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">
            {requireApp}
          </span>
        )}
      </span>
      <span
        className={cn(
          'inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold',
          needsApp
            ? 'border border-border/60 bg-background text-foreground'
            : 'border border-primary/30 bg-primary/10 text-primary',
          !needsApp && (starting || capReached) && 'opacity-70'
        )}
      >
        {starting ? (
          <>
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
            {COPY.loading}
          </>
        ) : needsApp ? (
          <>
            <Plug aria-hidden="true" className="size-3.5" />
            {COPY.connectApp}
          </>
        ) : (
          <>
            <ArrowUpLeft aria-hidden="true" className="size-3.5" />
            {COPY.newThread}
          </>
        )}
      </span>
    </>
  );

  const className = cn(
    'flex w-full items-start gap-3 rounded-2xl border border-border/50 bg-card/60 px-4 py-3.5 text-start',
    'transition-safe duration-150 ease-out',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
    needsApp
      ? 'hover:border-primary/30 hover:bg-primary/10'
      : 'hover:border-primary/30 hover:bg-primary/10 disabled:pointer-events-none disabled:opacity-60'
  );

  if (needsApp) {
    return (
      <li>
        <Link
          href={connectHref}
          data-specialist-key={entry.key}
          aria-label={`${actionName}. ${requireApp}. ${COPY.connectApp}`}
          className={className}
        >
          {content}
        </Link>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        data-specialist-key={entry.key}
        onClick={(event) => onStart(entry, event.currentTarget)}
        disabled={starting || capReached}
        aria-label={`${actionName}. ${COPY.newThread}`}
        aria-describedby={capReached ? capId : undefined}
        className={className}
      >
        {content}
      </button>
    </li>
  );
}
