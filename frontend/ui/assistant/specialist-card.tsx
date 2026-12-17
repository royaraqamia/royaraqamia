import Link from 'next/link';
import { Camera, Pencil, Plug } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { PlusIcon } from '@/frontend/ui/shared/plus-icon';
import { MessageCta } from '@/frontend/ui/shared/message-cta';
import { ProfileHeader } from '@/frontend/ui/shared/profile-header';
import { PROFILE_CHAT_COPY } from '@/frontend/ui/shared/profile-chat-copy';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import { TEAM_GITHUB_APP_ID, teamRequiresAppSentence } from '@/shared/contracts/team-constants';
import type { TeamSpecialist } from '@/shared/contracts/team';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';

import { ASSISTANT_HOME_COPY as COPY } from './assistant-home-copy';

/**
 * One hireable specialist (team spec surface 1, #2012).
 *
 * The card mirrors the general assistant's: the face opens the avatar dialog,
 * the pen beside the name opens the identity dialog, and the door below starts a
 * draft. No control nests inside another. In the hero slot the card takes the
 * member profile's header shape — the cover, the large avatar that overlaps it,
 * the name at the profile's scale, the badges on their own line beneath it and
 * the role at the bio's size — while the forty roster rows keep the compact row.
 */
export function SpecialistCard({
  entry,
  identity,
  memberId,
  onlineLabel,
  onStart,
  onEditIdentity,
  onEditAvatar,
  editing,
  pinned = false,
}: {
  entry: TeamSpecialist;
  identity: AssistantIdentity | null;
  /** The member's id: the hero's cover is the one their public profile draws. */
  memberId: string;
  /** «متَّصلة الآن» in the voice the member chose: a specialist is always available. */
  onlineLabel: string;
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

  const scope = (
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
  );

  const requiredNameBadge = identity?.customName ? (
    <span className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
      {entry.nameAr}
    </span>
  ) : null;

  if (pinned) {
    const face = (
      <button
        type="button"
        onClick={onEditAvatar}
        disabled={editing}
        aria-label={COPY.faceLabel.replace('{name}', displayName)}
        className="group relative size-20 shrink-0 rounded-full transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-60"
      >
        <SpecialistMark
          variant={entry.markVariant}
          name={entry.nameAr}
          avatarUrl={identity?.avatarUrl}
          className="size-full"
          online
          onlineLabel={onlineLabel}
          presenceSide="start"
        />
        <span className="absolute -bottom-0.5 -inset-e-0.5 flex size-5 items-center justify-center rounded-full border border-selected/20 bg-selected text-selected-foreground shadow-sm transition-transform duration-200 group-hover:scale-110">
          <Camera className="size-3" aria-hidden="true" />
        </span>
      </button>
    );

    return (
      <ProfileHeader memberId={memberId} avatar={face} dataVisual="assistant-pinned-specialist">
        <div className="min-w-0 w-full">
          {/* The pen trails the name without taking part in its width, so the
              hero's name stays centred in the header at every breakpoint. */}
          <div className="relative mx-auto inline-flex max-w-full items-center">
            <h2 className="max-w-full truncate text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {displayName}
            </h2>
            <span className="absolute inset-s-full top-1/2 ms-1.5 flex -translate-y-1/2 items-center whitespace-nowrap">
              {pen}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
            {requiredNameBadge}
            {scope}
          </div>

          <p className="mx-auto mt-4 max-w-prose text-sm leading-relaxed text-muted-foreground">
            {entry.roleAr}
          </p>

          {needsApp && (
            <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-400">
              {requireApp}
            </p>
          )}

          {needsApp ? (
            <Link
              href={connectHref}
              data-specialist-key={entry.key}
              aria-label={`${actionName}. ${requireApp}. ${COPY.connectApp}`}
              className="mt-5 inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-background px-3 py-2 text-xs font-bold text-foreground transition-safe hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <Plug aria-hidden="true" className="size-3.5" />
              {COPY.connectApp}
            </Link>
          ) : (
            <MessageCta
              label={PROFILE_CHAT_COPY.message}
              onClick={(event) => onStart(entry, event.currentTarget)}
              specialistKey={entry.key}
              className="mt-5"
            />
          )}
        </div>
      </ProfileHeader>
    );
  }

  return (
    <section
      aria-label={actionName}
      className="flex flex-col gap-3 rounded-2xl border border-border/50 bg-card/60 p-4 sm:flex-row sm:items-center"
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
          online
          onlineLabel={onlineLabel}
          presenceSide="start"
        />
        <span className="absolute -bottom-0.5 -inset-e-0.5 flex size-5 items-center justify-center rounded-full border border-selected/20 bg-selected text-selected-foreground shadow-sm transition-transform duration-200 group-hover:scale-110">
          <Camera className="size-3" aria-hidden="true" />
        </span>
      </button>

      <div className="min-w-0 flex-1 space-y-1 text-start">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-bold text-foreground sm:text-base">
            {displayName}
          </span>
          {requiredNameBadge}
          {scope}
          {pen}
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
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-background px-3 py-2 text-xs font-bold text-foreground transition-safe hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <Plug aria-hidden="true" className="size-3.5" />
          {COPY.connectApp}
        </Link>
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
