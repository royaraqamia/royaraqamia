'use client';

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, RotateCcw, Search, X } from 'lucide-react';

import { getTeamSpecialists } from '@/frontend/api/chats';
import { foldArabic } from '@/frontend/shared/arabic-fold';
import { replaceSearch } from '@/frontend/shared/replace-search';
import { useSession } from '@/frontend/state/session-provider';
import {
  loadAssistantIdentities,
  useAssistantIdentities,
} from '@/frontend/state/assistant-identity-cache';
import { useBackAction } from '@/frontend/ui/navbar/use-back';
import { TabChips } from '@/frontend/ui/primitives/tab-chips';
import { LoadingList } from '@/frontend/ui/shared/loading-skeletons';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import { MemberAvatar } from '@/frontend/ui/shared/member-avatar';
import { MemberHandle } from '@/frontend/ui/shared/member-handle';
import { PlusIcon } from '@/frontend/ui/shared/plus-icon';
import { SearchField } from '@/frontend/ui/shared/search-field';
import { ASSISTANT_HOME_COPY } from '@/frontend/ui/assistant/assistant-home-copy';
import { SpecialistPickerRow } from '@/frontend/ui/assistant/specialist-picker-row';
import {
  divisionLabel,
  groupByDivision,
  teamSpecialistMatches,
} from '@/frontend/ui/assistant/team-search';
import { assistantOnlineLabels } from '@/frontend/ui/chats/last-seen-labels';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';
import type { ChatPeer } from '@/shared/contracts/chat';
import type { TeamDivision, TeamSpecialist } from '@/shared/contracts/team';

import { NEW_CHAT_PICKER_COPY as COPY } from './new-chat-picker-copy';
import { useMemberSearch } from './use-member-search';

type PickerTab = 'members' | 'team';

/**
 * How many specialists the roster mounts at once (#2236).
 *
 * The catalogue is hundreds of entries and will keep growing; drawing every
 * row puts hundreds of controls in the tab order and a long document behind
 * one screen. The page keeps the whole catalogue in memory for search and
 * reveals the next page through the visible «عرض المزيد» control.
 */
export const TEAM_ROSTER_PAGE_SIZE = 20;

const TABS = [
  { id: 'members', label: COPY.tabMembers },
  { id: 'team', label: COPY.tabTeam },
] as const;

/** The tab a shared or refreshed address asks for; the default is «الأشخاص». */
function tabFromSearch(search: string): PickerTab {
  return new URLSearchParams(search).get('tab') === 'team' ? 'team' : 'members';
}

/**
 * «محادثة جديدة»: the two doors a conversation starts from (ADR-0234's
 * 2026-12-11 amendment).
 *
 * «الأشخاص» filters the visible directory the page was prerendered with, and
 * asks the authenticated member search only when that roster cannot answer the
 * word — the roster is one cached page, the directory is everyone. «الوكلاء»
 * loads the catalogue the first time the tab is opened, because a member who
 * writes to a person should not pay for forty specialist cards.
 *
 * The tab lives in the address as a view of this page, never as a route
 * (ADR-0147): `replaceSearch` keeps the entry the member is on, so Back leaves
 * for the Chats list instead of walking back through tabs, and the page itself
 * stays a prerendered document. That is also why the tab is read from
 * `window.location` in an effect instead of `useSearchParams`: the latter would
 * push the roster out of the document and into a client render.
 */
export function NewChatPickerView({ members }: { members: ChatPeer[] }) {
  const goBack = useBackAction('/chats');
  const { user, isLoading: sessionLoading, assistantVoice } = useSession();
  const identities = useAssistantIdentities();

  const [tab, setTab] = useState<PickerTab>('members');
  const [query, setQuery] = useState('');

  /** The team's own read, started when the tab is first opened. */
  const [team, setTeam] = useState<TeamSpecialist[]>([]);
  const [teamStatus, setTeamStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');

  useEffect(() => {
    setTab(tabFromSearch(window.location.search));
  }, []);

  useEffect(() => {
    if (user && tab === 'team') void loadAssistantIdentities();
  }, [user, tab]);

  useEffect(() => {
    if (tab !== 'team' || !user || teamStatus !== 'idle') return;

    setTeamStatus('loading');
    void getTeamSpecialists()
      .then((entries) => {
        setTeam(entries);
        setTeamStatus('ready');
      })
      .catch(() => setTeamStatus('failed'));
  }, [tab, user, teamStatus]);

  const selectTab = useCallback((id: string) => {
    const next: PickerTab = id === 'team' ? 'team' : 'members';
    setTab(next);
    setQuery('');
    // The default tab keeps the canonical address; only the second one names itself.
    replaceSearch(next === 'team' ? '?tab=team' : '');
  }, []);

  // Typing never waits on a list re-render, whichever tab is on screen.
  const deferredQuery = useDeferredValue(query.trim());
  const foldedQuery = foldArabic(deferredQuery);

  /**
   * The address carries no session, so the server roster cannot know which row
   * is the member. It is dropped on the client, and a session that is still
   * loading simply keeps it for one paint rather than a list that flips whole.
   */
  const selfId = user?.id ?? null;

  /**
   * The visible directory, in the order a person scans a list — alphabetical,
   * not the roster's newest-first — and without the member's own row.
   */
  const visibleMembers = useMemo(() => {
    const rows = members.filter((member) => member.id !== selfId);
    return [...rows].sort((left, right) =>
      (left.name ?? left.username).localeCompare(right.name ?? right.username, 'ar')
    );
  }, [members, selfId]);

  const memberMatches = useMemo(
    () =>
      foldedQuery === ''
        ? visibleMembers
        : visibleMembers.filter((member) =>
            foldArabic(`${member.name ?? ''} ${member.username}`).includes(foldedQuery)
          ),
    [visibleMembers, foldedQuery]
  );

  /**
   * The roster is one page of the directory, so a word it cannot answer is asked
   * of the authenticated search — the same policy the member picker has always
   * had (#2303). While the local list can answer, no request is spent.
   */
  const askDirectory = tab === 'members' && foldedQuery !== '' && memberMatches.length === 0;
  const { results: directoryMatches, busy: isSearching } = useMemberSearch(
    query.trim(),
    askDirectory
  );

  const memberRows = useMemo(() => {
    if (memberMatches.length > 0) return memberMatches;
    return directoryMatches.filter((member) => member.id !== selfId);
  }, [memberMatches, directoryMatches, selfId]);

  const teamMatches = useMemo(
    () =>
      foldedQuery === '' ? team : team.filter((entry) => teamSpecialistMatches(entry, foldedQuery)),
    [team, foldedQuery]
  );
  const teamGroups = useMemo(() => groupByDivision(teamMatches), [teamMatches]);

  const onlineLabel = assistantOnlineLabels(assistantVoice).assistantOnline;
  const isMembers = tab === 'members';

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-x-clip bg-card/60 sm:overflow-hidden sm:rounded-2xl sm:border sm:border-border/70 sm:shadow-xs">
      <header className="flex shrink-0 items-center gap-3 border-b border-border/40 bg-card px-3 py-3">
        <button
          type="button"
          onClick={goBack}
          aria-label={COPY.back}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
        >
          <ArrowRight className="size-5" aria-hidden="true" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">{COPY.title}</h1>
      </header>

      <div className="shrink-0 space-y-3 border-b border-border/40 bg-card px-3 py-3">
        <TabChips
          label={COPY.tabsLabel}
          items={TABS}
          activeId={tab}
          onSelect={selectTab}
          idPrefix="chat-start"
          panelId="chat-start-panel"
        />

        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute inset-s-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/40"
          />
          <SearchField
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={isMembers ? COPY.searchMembersLabel : COPY.searchTeamLabel}
            placeholder={isMembers ? COPY.searchMembersPlaceholder : COPY.searchTeamPlaceholder}
            dir={query ? 'auto' : 'rtl'}
          />
          {query !== '' && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={COPY.searchClear}
              className="absolute inset-e-3 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-muted-foreground/20 text-muted-foreground transition-colors hover:bg-muted-foreground/30"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div
        id="chat-start-panel"
        role="tabpanel"
        aria-labelledby={`chat-start-tab-${tab}`}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 dialog-scrollbar dialog-scrollbar-touch-none"
      >
        {isMembers ? (
          <MembersPanel
            rows={memberRows}
            query={query.trim()}
            foldedQuery={foldedQuery}
            isSearching={isSearching}
          />
        ) : (
          <TeamPanel
            key={foldedQuery}
            user={user}
            sessionLoading={sessionLoading}
            status={teamStatus}
            groups={teamGroups}
            query={query.trim()}
            foldedQuery={foldedQuery}
            identities={identities}
            onlineLabel={onlineLabel}
            onRetry={() => setTeamStatus('idle')}
          />
        )}
      </div>
    </div>
  );
}

/** The quiet line a list draws in place of rows. */
function EmptyLine({ children }: { children: string }) {
  return (
    <p className="rounded-2xl border border-dashed border-border/60 px-4 py-3 text-xs text-muted-foreground">
      {children}
    </p>
  );
}

function MembersPanel({
  rows,
  query,
  foldedQuery,
  isSearching,
}: {
  rows: ChatPeer[];
  query: string;
  foldedQuery: string;
  isSearching: boolean;
}) {
  if (rows.length > 0) {
    return (
      <ul aria-label={COPY.membersAria} className="space-y-0.5">
        {rows.map((member) => (
          <li key={member.id}>
            <MemberRow member={member} />
          </li>
        ))}
      </ul>
    );
  }

  if (foldedQuery === '') return <EmptyLine>{COPY.membersEmpty}</EmptyLine>;
  if (isSearching) {
    return (
      <p role="status" aria-live="polite" className="px-2 py-3 text-xs text-muted-foreground">
        {COPY.searching}
      </p>
    );
  }
  if (query.length < 2) return <EmptyLine>{COPY.shortQuery}</EmptyLine>;
  return <EmptyLine>{COPY.noMemberResults.replace('{query}', query)}</EmptyLine>;
}

/**
 * One person in the list. The row is the link — a tap opens the request screen,
 * which resolves an existing thread before it sends anything — and the route is
 * fetched on intent rather than for every row in the viewport.
 *
 * Memoized because typing filters this list on every keystroke: a row whose
 * member is the same object has nothing new to draw (#2303).
 */
const MemberRow = memo(function MemberRow({ member }: { member: ChatPeer }) {
  const [prefetch, setPrefetch] = useState(false);
  const name = member.name ?? member.username;

  return (
    <Link
      href={`/chats/new?to=${encodeURIComponent(member.username)}`}
      prefetch={prefetch}
      onPointerEnter={() => setPrefetch(true)}
      onPointerDown={() => setPrefetch(true)}
      onFocus={() => setPrefetch(true)}
      className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-safe hover:bg-muted/50 focus-visible:bg-accent focus-visible:outline-none"
    >
      <MemberAvatar name={name} avatarUrl={member.avatarUrl} size="sm" ring={false} />
      <span className="min-w-0 flex-1 text-start">
        <span className="block truncate text-sm font-bold text-foreground">{name}</span>
        <MemberHandle username={member.username} />
      </span>
      <PlusIcon className="size-5 shrink-0 text-primary/70" aria-hidden="true" />
    </Link>
  );
});

function TeamPanel({
  user,
  sessionLoading,
  status,
  groups,
  query,
  foldedQuery,
  identities,
  onlineLabel,
  onRetry,
}: {
  user: { id: string } | null;
  sessionLoading: boolean;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  groups: Array<[TeamDivision, TeamSpecialist[]]>;
  query: string;
  foldedQuery: string;
  identities: Readonly<Record<string, AssistantIdentity>>;
  onlineLabel: string;
  onRetry: () => void;
}) {
  if (sessionLoading && !user) {
    return <LoadingList label={COPY.teamLoading} rows={5} framed={false} />;
  }

  if (!user) {
    return (
      <LockedCard
        title={ASSISTANT_HOME_COPY.guestTitle}
        body={ASSISTANT_HOME_COPY.guestBody}
        href={`/auth/login?redirect=${encodeURIComponent('/chats/start?tab=team')}`}
        ctaLabel={ASSISTANT_HOME_COPY.signIn}
      />
    );
  }

  if (status === 'failed') {
    return (
      <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-center">
        <p className="text-sm font-bold text-destructive">{COPY.teamFailed}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mx-auto inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <RotateCcw aria-hidden="true" className="h-4 w-4" />
          <span>{COPY.retry}</span>
        </button>
      </div>
    );
  }

  if (status === 'idle' || status === 'loading') {
    return <LoadingList label={COPY.teamLoading} rows={5} framed={false} />;
  }

  if (groups.length === 0) {
    if (foldedQuery === '') return <EmptyLine>{COPY.teamEmpty}</EmptyLine>;
    if (query.length < 2) return <EmptyLine>{COPY.shortQuery}</EmptyLine>;
    return <EmptyLine>{COPY.noTeamResults.replace('{query}', query)}</EmptyLine>;
  }

  return <TeamRoster groups={groups} identities={identities} onlineLabel={onlineLabel} />;
}

/**
 * The bounded roster: a page of entries at a time, grouped by division with a
 * heading per group rather than a landmark per card or division (#2236). The
 * «عرض المزيد» control extends the same page, so the tab order follows what is
 * on screen while the search still filters the whole catalogue in memory.
 */
function TeamRoster({
  groups,
  identities,
  onlineLabel,
}: {
  groups: Array<[TeamDivision, TeamSpecialist[]]>;
  identities: Readonly<Record<string, AssistantIdentity>>;
  onlineLabel: string;
}) {
  const [limit, setLimit] = useState(TEAM_ROSTER_PAGE_SIZE);
  const total = groups.reduce((sum, [, entries]) => sum + entries.length, 0);
  const shown: Array<[TeamDivision, TeamSpecialist[]]> = [];
  let remaining = limit;
  for (const [division, entries] of groups) {
    if (remaining <= 0) break;
    const page = entries.slice(0, remaining);
    shown.push([division, page]);
    remaining -= page.length;
  }
  const hasMore = total > limit;

  return (
    <section aria-label={COPY.teamAria} className="space-y-3">
      {shown.map(([division, entries]) => (
        <div key={division}>
          <h2 className="px-2 pb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            {divisionLabel(division)}
          </h2>
          <ul className="space-y-0.5">
            {entries.map((entry) => (
              <li key={entry.key}>
                <SpecialistPickerRow
                  entry={entry}
                  identity={identities[entry.key] ?? null}
                  onlineLabel={onlineLabel}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}

      {hasMore && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setLimit((current) => current + TEAM_ROSTER_PAGE_SIZE)}
            className="inline-flex items-center justify-center rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            {COPY.teamShowMore}
          </button>
        </div>
      )}
    </section>
  );
}
