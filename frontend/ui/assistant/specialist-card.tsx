import Link from 'next/link';
import { ArrowUpLeft, Camera, Pencil, Plug } from 'lucide-react';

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
 * The main control opens a draft; the two small controls beside it edit the
 * specialist's words and face in separate dialogs. All three controls sit at
 * the same level of the card, so none is nested inside another button.
 */
export function SpecialistCard({
  entry,
  onStart,
  onEditIdentity,
  onEditAvatar,
  editing,
}: {
  entry: TeamSpecialist;
  onStart: (entry: TeamSpecialist, trigger: HTMLButtonElement) => void;
  onEditIdentity: () => void;
  onEditAvatar: () => void;
  editing: boolean;
}) {
  const scopeLabel = entry.scope === 'acts' ? COPY.actsBadge : COPY.advisesBadge;
  const missingApps = entry.requiredApps.filter((app) => !app.connected);
  const needsApp = missingApps.length > 0;
  const missingNames = missingApps.map((app) => app.name).join('، ');
  const requireApp = teamRequiresAppSentence(missingNames);
  const actionName = `${entry.nameAr} — ${scopeLabel}`;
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
            : 'border border-primary/30 bg-primary/10 text-primary'
        )}
      >
        {needsApp ? (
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
    'flex min-w-0 flex-1 items-start gap-3 px-4 py-3.5 text-start',
    'transition-safe duration-150 ease-out',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
    'hover:border-primary/30 hover:bg-primary/10'
  );

  const editControls = (
    <div className="flex shrink-0 flex-col gap-1.5 pe-3 pt-3.5">
      <button
        type="button"
        onClick={onEditIdentity}
        disabled={editing}
        aria-label={`${COPY.generalEdit}: ${entry.nameAr}`}
        className="inline-flex size-7 items-center justify-center rounded-lg border border-border/50 bg-card/60 text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-60"
      >
        <Pencil className="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onEditAvatar}
        disabled={editing}
        aria-label={COPY.faceLabel.replace('{name}', entry.nameAr)}
        className="inline-flex size-7 items-center justify-center rounded-lg border border-border/50 bg-card/60 text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-60"
      >
        <Camera className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );

  const shell = 'flex items-start rounded-2xl border border-border/50 bg-card/60';

  if (needsApp) {
    return (
      <li className={shell}>
        <Link
          href={connectHref}
          data-specialist-key={entry.key}
          aria-label={`${actionName}. ${requireApp}. ${COPY.connectApp}`}
          className={className}
        >
          {content}
        </Link>
        {editControls}
      </li>
    );
  }

  return (
    <li className={shell}>
      <button
        type="button"
        data-specialist-key={entry.key}
        onClick={(event) => onStart(entry, event.currentTarget)}
        aria-label={`${actionName}. ${COPY.newThread}`}
        className={className}
      >
        {content}
      </button>
      {editControls}
    </li>
  );
}
