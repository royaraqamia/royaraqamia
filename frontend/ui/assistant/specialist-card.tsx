import Link from 'next/link';
import { Camera, Pencil, Plug } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { PlusIcon } from '@/frontend/ui/shared/plus-icon';
import { MessageCta } from '@/frontend/ui/shared/message-cta';
import { PROFILE_CHAT_COPY } from '@/frontend/ui/shared/profile-chat-copy';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import {
  TEAM_GITHUB_APP_ID,
  teamRequiresAppSentence,
  type TeamSpecialist,
} from '@/shared/contracts/team';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';

import { ASSISTANT_HOME_COPY as COPY } from './assistant-home-copy';

/**
 * One hireable specialist (team spec surface 1, #2012).
 *
 * The card mirrors the general assistant's: the face opens the avatar dialog,
 * the pen beside the name opens the identity dialog, and the door below starts a
 * draft. No control nests inside another. In the hero slot, the face and the
 * name share the general card's centred frame while the role, the app warning
 * and the action keep their place; the forty roster rows keep the compact row.
 */
export function SpecialistCard({
  entry,
  identity,
  onStart,
  onEditIdentity,
  onEditAvatar,
  editing,
  pinned = false,
}: {
  entry: TeamSpecialist;
  identity: AssistantIdentity | null;
  onStart: (entry: TeamSpecialist, trigger: HTMLButtonElement) => void;
  onEditIdentity: () => void;
  onEditAvatar: () => void;
  editing: boolean;
  pinned?: boolean;
}) {
  const scopeLabel = entry.scope === 'acts' ? COPY.actsBadge : COPY.advisesBadge;
  const missingApps = entry.requiredApps.filter((app) => !app.connected);
  const needsApp = missingApps.length > 0;
  const missingNames = missingApps.map((app) => app.name).join('، ');
  const requireApp = teamRequiresAppSentence(missingNames);
  const displayName = identity?.customName ?? entry.nameAr;
  const actionName = `${displayName} — ${scopeLabel}`;
  const connectHref = missingApps.some((app) => app.id === TEAM_GITHUB_APP_ID)
    ? '/coding'
    : '/mcp/apps';

  const pen = (
    <button
      type="button"
      onClick={onEditIdentity}
      disabled={editing}
      aria-label={`${COPY.generalEdit}: ${displayName}`}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-card/60 text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-60"
    >
      <Pencil className="size-3.5" aria-hidden="true" />
    </button>
  );

  return (
    <section
      aria-label={actionName}
      className={cn(
        'flex flex-col gap-3 rounded-2xl border p-4',
        pinned ? 'items-center text-center' : 'sm:flex-row sm:items-center',
        pinned ? 'border-primary/25 bg-primary/5' : 'border-border/50 bg-card/60'
      )}
    >
      <button
        type="button"
        onClick={onEditAvatar}
        disabled={editing}
        aria-label={COPY.faceLabel.replace('{name}', displayName)}
        className="group relative size-14 shrink-0 rounded-full transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-60"
      >
        <SpecialistMark
          variant={entry.markVariant}
          name={entry.nameAr}
          avatarUrl={identity?.avatarUrl}
          className="size-full"
        />
        <span className="absolute -bottom-0.5 -inset-e-0.5 flex size-5 items-center justify-center rounded-full border border-selected/20 bg-selected text-selected-foreground shadow-sm transition-transform duration-200 group-hover:scale-110">
          <Camera className="size-3" aria-hidden="true" />
        </span>
      </button>

      <div className={cn('min-w-0 flex-1 space-y-1', pinned && 'w-full text-start')}>
        <div className={cn('flex flex-wrap items-center gap-1.5', pinned && 'justify-center')}>
          {pinned ? (
            <div className="relative inline-flex max-w-full items-center">
              <span className="max-w-full truncate text-sm font-bold text-foreground sm:text-base">
                {displayName}
              </span>
              {/* The trailing marks trail the name without taking part in its
                  width, so the hero's name stays centred beside the face. */}
              <span className="absolute inset-s-full top-1/2 ms-1.5 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap">
                {identity?.customName ? (
                  <span className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                    {entry.nameAr}
                  </span>
                ) : null}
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
                {pen}
              </span>
            </div>
          ) : (
            <>
              <span className="truncate text-sm font-bold text-foreground sm:text-base">
                {displayName}
              </span>
              {identity?.customName ? (
                <span className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                  {entry.nameAr}
                </span>
              ) : null}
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
              {pen}
            </>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{entry.roleAr}</p>
        {needsApp && (
          <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{requireApp}</p>
        )}
      </div>

      {needsApp ? (
        <Link
          href={connectHref}
          data-specialist-key={entry.key}
          aria-label={`${actionName}. ${requireApp}. ${COPY.connectApp}`}
          className={cn(
            'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-background px-3 py-2 text-xs font-bold text-foreground transition-safe hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
            pinned && 'self-start'
          )}
        >
          <Plug aria-hidden="true" className="size-3.5" />
          {COPY.connectApp}
        </Link>
      ) : pinned ? (
        <MessageCta
          label={PROFILE_CHAT_COPY.message}
          onClick={(event) => onStart(entry, event.currentTarget)}
          specialistKey={entry.key}
        />
      ) : (
        <button
          type="button"
          data-specialist-key={entry.key}
          onClick={(event) => onStart(entry, event.currentTarget)}
          aria-label={`${actionName}. ${COPY.newThread}`}
          title={COPY.newThread}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary transition-safe hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <PlusIcon className="size-5" aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
