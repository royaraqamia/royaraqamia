'use client';

import { memo, useState } from 'react';
import Link from 'next/link';
import { Plug } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { PlusIcon } from '@/frontend/ui/shared/plus-icon';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import { TEAM_GITHUB_APP_ID, teamRequiresAppSentence } from '@/shared/contracts/team-constants';
import type { TeamSpecialist } from '@/shared/contracts/team';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';

import { ASSISTANT_HOME_COPY as COPY } from './assistant-home-copy';

/**
 * One hireable specialist in the new-chat picker (ADR-0234's 2026-12-11
 * amendment).
 *
 * It is the roster row without the card's edit controls: the face is a mark,
 * not a dialog opener, and the pen stays in the chat header's settings screen, so
 * a picker never looks like a settings page. The whole row starts the draft
 * (`/chats/new?specialist=<key>`), which writes nothing until the first message
 * (ADR-0113's amendment). A row whose required app is missing cannot start a
 * thread, so it carries the connect door instead of the row link — the same
 * shape the card has always had.
 *
 * Memoized because the picker filters forty entries on every keystroke: a row
 * whose entry and identity are the same objects has nothing new to draw.
 */
export const SpecialistPickerRow = memo(function SpecialistPickerRow({
  entry,
  identity,
  onlineLabel,
}: {
  entry: TeamSpecialist;
  identity: AssistantIdentity | null;
  /** «متَّصلة الآن» in the voice the member chose: a specialist is always available. */
  onlineLabel: string;
}) {
  /** The route is dynamic, so the page is fetched on intent, not for all 40 rows. */
  const [prefetch, setPrefetch] = useState(false);

  const displayName = identity?.customName ?? entry.nameAr;
  const scopeLabel = entry.scope === 'acts' ? COPY.actsBadge : COPY.advisesBadge;
  const missingApps = entry.requiredApps.filter((app) => !app.connected);
  const needsApp = missingApps.length > 0;
  const requireApp = teamRequiresAppSentence(missingApps.map((app) => app.name).join('، '));
  const connectHref = missingApps.some((app) => app.id === TEAM_GITHUB_APP_ID)
    ? '/coding'
    : '/mcp/apps';
  const startHref = `/chats/new?specialist=${encodeURIComponent(entry.key)}`;
  const actionName = `${displayName} — ${scopeLabel}`;

  const body = (
    <>
      <SpecialistMark
        variant={entry.markVariant}
        name={entry.nameAr}
        avatarUrl={identity?.avatarUrl}
        className="size-10"
        online
        onlineLabel={onlineLabel}
      />
      <span className="min-w-0 flex-1 text-start">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-bold text-foreground">{displayName}</span>
          {identity?.customName ? (
            <span className="shrink-0 rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
              {entry.nameAr}
            </span>
          ) : null}
          <span
            className={cn(
              'shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold',
              entry.scope === 'acts'
                ? 'border-primary/30 bg-primary/10 text-primary'
                : 'border-border/60 bg-muted/50 text-muted-foreground'
            )}
          >
            {scopeLabel}
          </span>
        </span>
        <span className="mt-0.5 line-clamp-1 text-xs leading-relaxed text-muted-foreground">
          {entry.roleAr}
        </span>
        {needsApp ? (
          <span className="mt-0.5 block text-xs font-medium text-amber-700 dark:text-amber-400">
            {requireApp}
          </span>
        ) : null}
      </span>
    </>
  );

  if (needsApp) {
    return (
      <div className="flex items-center gap-3 rounded-xl px-2 py-2.5">
        {body}
        <Link
          href={connectHref}
          aria-label={`${actionName}. ${requireApp}. ${COPY.connectApp}`}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-background px-3 py-2 text-xs font-bold text-foreground transition-safe hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <Plug aria-hidden="true" className="size-3.5" />
          {COPY.connectApp}
        </Link>
      </div>
    );
  }

  return (
    <Link
      href={startHref}
      prefetch={prefetch}
      onPointerEnter={() => setPrefetch(true)}
      onPointerDown={() => setPrefetch(true)}
      onFocus={() => setPrefetch(true)}
      data-specialist-key={entry.key}
      aria-label={`${actionName}. ${COPY.newThread}`}
      className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-safe hover:bg-muted/50 focus-visible:bg-accent focus-visible:outline-none"
    >
      {body}
      <PlusIcon className="size-5 shrink-0 text-primary/70" aria-hidden="true" />
    </Link>
  );
});
