'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  ArrowUpLeft,
  Brain,
  Camera,
  ChevronDown,
  Cpu,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { getAssistantIdentity } from '@/frontend/api/assistant-identity';
import {
  archiveChat,
  getArchivedChatThreads,
  getChatThreads,
  getTeamSpecialists,
  startAssistantChat,
  startSpecialistThread,
  unarchiveChat,
} from '@/frontend/api/chats';
import { writeAssistantSnapshot } from '@/frontend/api/chats/assistant-cache';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { useSession } from '@/frontend/state/session-provider';
import { cn } from '@/frontend/shared/cn';
import { Button } from '@/frontend/ui/primitives/button';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import { AssistantOrb } from '@/frontend/ui/assistant/assistant-orb';
import { AssistantMark } from '@/frontend/ui/chats/assistant-mark';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import { CHATS_LIST_COPY } from '@/frontend/ui/chats/chats-panel-copy';
import {
  ASSISTANT_KEY_DEFAULT,
  type AssistantIdentity,
} from '@/shared/contracts/assistant-identity';
import type { ChatConversationSummary } from '@/shared/contracts/chat';
import type { TeamDivision, TeamSpecialist } from '@/shared/contracts/team';

import { ASSISTANT_HOME_COPY as COPY } from './assistant-home-copy';
import { SpecialistCard } from './specialist-card';

/**
 * The hub's first screen is the roster and the member's threads. The two lower
 * panels and the identity editor are separate chunks: the panels arrive after
 * hydration, and the dialog loads on the tap that opens it (#2117). None of
 * them belongs in the document's own script list.
 */
const AssistantGrantsView = dynamic(
  () => import('@/frontend/ui/assistant/grants-view').then((mod) => mod.AssistantGrantsView),
  { ssr: false }
);

const AssistantAuditView = dynamic(
  () => import('@/frontend/ui/assistant/audit-view').then((mod) => mod.AssistantAuditView),
  { ssr: false }
);

const SpecialistIdentityDialog = dynamic(
  () =>
    import('@/frontend/ui/chats/specialist-identity-dialog').then(
      (mod) => mod.SpecialistIdentityDialog
    ),
  { ssr: false }
);

/**
 * `/assistant` is «الفريق», the fleet's door (ADR-0234, #2012).
 *
 * The page reads the code catalogue through `GET /api/chats/specialists` (never
 * the module), the member's live threads through the list's own read, and the
 * archived ones through the same read with the archive filter. A card starts a
 * thread whose surface is `/chats/[id]`; the general assistant is a card too and
 * its pen opens the one identity dialog the chat header draws. Grants and the
 * two existing rows stay below the roster, so nothing the page did before is
 * lost.
 *
 * Every state is drawn: first run, loading, a read failure with retry, a search
 * with no result, a specialist whose required app is missing, an archived empty
 * state, and the cap with its exit. The page itself is a data-free document —
 * the reads and the guard run on the client, as the rest of the account area
 * does (#448).
 */

/** The most live agent threads the hub follows before it stops paging. */
const LIVE_PAGE_LIMIT = 5;

/**
 * The card that opened a thread, remembered across the navigation so the back
 * button lands focus where the member left it (team spec surface 1).
 */
const FOCUS_KEY = 'royaraqamia:team:focus';

function rememberFocus(key: string): void {
  try {
    sessionStorage.setItem(FOCUS_KEY, key);
  } catch {
    // Private mode: the page still works, it just does not restore focus.
  }
}

/** Fold Arabic marks and the alef/ya/ta forms so «طبيب» finds «طبيب أسنان». */
function normalizeArabic(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase();
}

function divisionLabel(division: TeamDivision): string {
  return COPY.divisionLabels[division] ?? division;
}

/** The label a thread row draws: the member's name, or the catalogue's name. */
function threadLabel(
  thread: ChatConversationSummary,
  assistantName: string,
  specialists: readonly TeamSpecialist[]
): string {
  if (!thread.specialistKey) return assistantName;
  const entry = specialists.find((specialist) => specialist.key === thread.specialistKey);
  return entry?.nameAr ?? thread.title;
}

function markVariantOf(
  thread: ChatConversationSummary,
  specialists: readonly TeamSpecialist[]
): number {
  return (
    specialists.find((specialist) => specialist.key === thread.specialistKey)?.markVariant ?? 1
  );
}

function previewOf(thread: ChatConversationSummary, label: string): string {
  const line = thread.lastMessage;
  if (!line) return CHATS_LIST_COPY.noMessages;
  if (line.hasAttachments && !line.body) return CHATS_LIST_COPY.attachmentOnly;
  const who =
    line.senderKind === 'agent' ? CHATS_LIST_COPY.agentPrefix.replace('{name}', label) : '';
  return `${who}${line.body ?? ''}`.trim();
}

function phaseOf(thread: ChatConversationSummary): string | null {
  if (thread.turnPhase === 'running') return CHATS_LIST_COPY.runningReply;
  if (thread.turnPhase === 'waiting') return CHATS_LIST_COPY.waitingReply;
  return null;
}

/** One bounded walk of the list's cursor; the cap bounds how far it can go. */
async function readAgentThreads(): Promise<ChatConversationSummary[]> {
  const threads: ChatConversationSummary[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < LIVE_PAGE_LIMIT; page += 1) {
    const result = await getChatThreads(cursor);
    threads.push(...result.threads.filter((thread) => thread.kind === 'agent'));
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return threads;
}

export function AssistantHomeView() {
  const router = useRouter();
  const { user, isLoading: isSessionLoading, refreshAssistantIdentity } = useSession();
  const { identity: localIdentity } = useLocalIdentity();

  const [identity, setIdentity] = useState<AssistantIdentity | null>(null);
  const [directory, setDirectory] = useState<TeamSpecialist[]>([]);
  const [liveLimit, setLiveLimit] = useState(20);
  const [live, setLive] = useState<ChatConversationSummary[]>([]);
  const [archived, setArchived] = useState<ChatConversationSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const [query, setQuery] = useState('');
  const [startingKey, setStartingKey] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [imageFailed, setImageFailed] = useState(false);

  const lastTrigger = useRef<HTMLButtonElement | null>(null);
  const seenPhase = useRef(new Map<string, ChatConversationSummary['turnPhase']>());

  const load = useCallback(async () => {
    setLoadFailed(false);
    setIsLoading(true);
    try {
      const [identityResult, team, liveThreads, archivedThreads] = await Promise.all([
        getAssistantIdentity(),
        getTeamSpecialists(),
        readAgentThreads(),
        getArchivedChatThreads(),
      ]);
      if (!identityResult.success || !identityResult.identity) {
        setLoadFailed(true);
        return;
      }
      setIdentity(identityResult.identity);
      setDirectory(team.specialists);
      setLiveLimit(team.liveLimit);
      setLive(liveThreads);
      setArchived(archivedThreads.filter((thread) => thread.kind === 'agent'));
    } catch {
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isSessionLoading || !user) return;
    void load();
  }, [isSessionLoading, user, load]);

  useEffect(() => {
    setImageFailed(false);
  }, [identity?.avatarUrl]);

  // Returning from a thread puts focus back on the card that opened it, or on
  // the general card's button; the key is cleared either way.
  useEffect(() => {
    if (isLoading || !identity) return;
    let key: string | null;
    try {
      key = sessionStorage.getItem(FOCUS_KEY);
      if (key) sessionStorage.removeItem(FOCUS_KEY);
    } catch {
      return;
    }
    if (!key) return;
    document.querySelector<HTMLElement>(`[data-specialist-key="${key}"]`)?.focus();
  }, [isLoading, identity]);

  // The running/waiting badge is spoken once per turn, not on every poll: the
  // phase is compared with what this page last saw for that thread.
  useEffect(() => {
    const said: string[] = [];
    for (const thread of live) {
      const previous = seenPhase.current.get(thread.id) ?? null;
      const next = thread.turnPhase ?? null;
      if (next !== previous && next) {
        said.push(`${threadLabel(thread, identity?.name ?? '', directory)}: ${phaseOf(thread)}`);
      }
      seenPhase.current.set(thread.id, next);
    }
    if (said.length > 0) setAnnouncement(said.join('، '));
  }, [live, identity?.name, directory]);

  const normalizedQuery = normalizeArabic(query.trim());
  const filtered = useMemo(
    () =>
      directory.filter(
        (entry) =>
          normalizedQuery === '' ||
          normalizeArabic(
            `${entry.nameAr} ${entry.roleAr} ${divisionLabel(entry.division)} ${entry.aliasLatin ?? ''} ${entry.key}`
          ).includes(normalizedQuery)
      ),
    [directory, normalizedQuery]
  );

  const groups = useMemo(() => {
    const byDivision = new Map<TeamDivision, TeamSpecialist[]>();
    for (const entry of filtered) {
      const list = byDivision.get(entry.division) ?? [];
      list.push(entry);
      byDivision.set(entry.division, list);
    }
    return [...byDivision.entries()];
  }, [filtered]);

  const specialistLive = live.filter((thread) => thread.specialistKey);
  const capReached = liveLimit > 0 && specialistLive.length >= liveLimit;
  const oldestLive = specialistLive[specialistLive.length - 1] ?? null;
  const firstRun = live.length === 0 && archived.length === 0;

  const openGeneral = async (trigger?: HTMLButtonElement) => {
    if (startingKey) return;
    lastTrigger.current = trigger ?? null;
    setStartingKey(ASSISTANT_KEY_DEFAULT);
    try {
      const result = await startAssistantChat();
      if (result.success && result.conversationId) {
        rememberFocus(ASSISTANT_KEY_DEFAULT);
        router.push(`/chats/${result.conversationId}`);
        return;
      }
      toast.error(result.error ?? COPY.newThreadFailed);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : COPY.newThreadFailed);
      lastTrigger.current?.focus();
    } finally {
      setStartingKey(null);
    }
  };

  const startSpecialist = async (entry: TeamSpecialist, trigger: HTMLButtonElement) => {
    if (startingKey) return;
    lastTrigger.current = trigger;
    setStartingKey(entry.key);
    try {
      const result = await startSpecialistThread(entry.key);
      if (result.success && result.conversationId) {
        rememberFocus(entry.key);
        router.push(`/chats/${result.conversationId}`);
        return;
      }
      toast.error(result.error ?? COPY.newThreadFailed);
      trigger.focus();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : COPY.newThreadFailed);
      trigger.focus();
    } finally {
      setStartingKey(null);
    }
  };

  const restore = async (thread: ChatConversationSummary) => {
    if (restoringId) return;
    setRestoringId(thread.id);
    try {
      const result = await unarchiveChat(thread.id);
      if (!result.success) {
        toast.error(result.error ?? COPY.restoreFailed);
        return;
      }
      setArchived((rows) => rows.filter((row) => row.id !== thread.id));
      setLive((rows) => [{ ...thread, archivedAt: null }, ...rows]);
      toast.success(COPY.restored);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : COPY.restoreFailed);
    } finally {
      setRestoringId(null);
    }
  };

  /**
   * The cap's exit (#2012): archive the oldest live specialist thread, which
   * hides it from the Chats tab and frees a slot. It is the same archive route
   * the thread menu calls — never a delete (ADR-0113 decision 5).
   */
  const archiveOldest = async () => {
    if (!oldestLive || archivingId) return;
    setArchivingId(oldestLive.id);
    try {
      const result = await archiveChat(oldestLive.id);
      if (!result.success) {
        toast.error(result.error ?? COPY.archiveFailed);
        return;
      }
      setLive((rows) => rows.filter((row) => row.id !== oldestLive.id));
      setArchived((rows) => [{ ...oldestLive, archivedAt: new Date().toISOString() }, ...rows]);
      toast.success(COPY.archivedToast);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : COPY.archiveFailed);
    } finally {
      setArchivingId(null);
    }
  };

  const onIdentitySaved = (next: AssistantIdentity) => {
    setIdentity(next);
    writeAssistantSnapshot(localIdentity, { name: next.name });
    void refreshAssistantIdentity();
  };

  if (isSessionLoading) {
    return <HomeSkeleton />;
  }

  if (!user) {
    return (
      <LockedCard
        title={COPY.guestTitle}
        body={COPY.guestBody}
        href={`/auth/login?redirect=${encodeURIComponent('/assistant')}`}
        ctaLabel={COPY.signIn}
      />
    );
  }

  if (isLoading && !identity) {
    return <HomeSkeleton />;
  }

  if (loadFailed && !identity) {
    return (
      <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-center">
        <p className="text-sm font-bold text-destructive">{COPY.loadFailed}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mx-auto inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <RotateCcw aria-hidden="true" className="h-4 w-4" />
          <span>{COPY.retry}</span>
        </button>
      </div>
    );
  }

  if (!identity) return null;

  const showAvatar = Boolean(identity.avatarUrl) && !imageFailed;

  return (
    <div className="space-y-8">
      <header className="space-y-1.5">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {COPY.pageTitle}
        </h1>
        <p className="text-sm text-muted-foreground">{COPY.pageLead}</p>
      </header>

      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 start-3.5 my-auto size-4 text-muted-foreground"
        />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={COPY.searchLabel}
          placeholder={COPY.searchPlaceholder}
          autoComplete="off"
          className="w-full rounded-2xl border border-border/60 bg-card/60 py-3 pe-11 ps-10 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        />
        {query !== '' && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={COPY.searchClear}
            className="absolute inset-y-0 end-2.5 my-auto inline-flex size-8 items-center justify-center rounded-xl text-muted-foreground transition-safe hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>

      {firstRun && (
        <section className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3.5">
          <h2 className="text-sm font-bold text-foreground">{COPY.firstRunTitle}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {COPY.firstRunBody}
          </p>
        </section>
      )}

      <GeneralCard
        identity={identity}
        showAvatar={showAvatar}
        starting={startingKey === ASSISTANT_KEY_DEFAULT}
        onEdit={() => setIdentityOpen(true)}
        onOpen={() => void openGeneral()}
        onImageError={() => setImageFailed(true)}
      />

      {(live.length > 0 || !firstRun) && (
        <section id="live" aria-labelledby="hub-live-title" className="space-y-2.5">
          <h2 id="hub-live-title" className="text-sm font-bold text-foreground">
            {COPY.liveTitle}
          </h2>
          {capReached && (
            <div
              id="hub-cap"
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-300"
            >
              <p className="min-w-0 flex-1">
                {COPY.capReached.replace('{count}', String(liveLimit))}
              </p>
              {oldestLive && (
                <button
                  type="button"
                  onClick={() => void archiveOldest()}
                  disabled={archivingId !== null}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-background/60 px-2.5 py-1 font-bold text-amber-900 transition-safe hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/30 disabled:opacity-60 dark:text-amber-200"
                >
                  {archivingId === oldestLive.id && (
                    <Loader2 aria-hidden="true" className="size-3 animate-spin" />
                  )}
                  {COPY.archiveOldest}
                </button>
              )}
            </div>
          )}
          {live.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border/60 px-4 py-3 text-xs text-muted-foreground">
              {COPY.liveEmpty}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {live.map((thread) => (
                <LiveThreadRow
                  key={thread.id}
                  thread={thread}
                  label={threadLabel(thread, identity.name, directory)}
                  markVariant={markVariantOf(thread, directory)}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {!firstRun && (
        <section aria-labelledby="hub-archived-title">
          <details
            open={archivedOpen}
            onToggle={(event) => setArchivedOpen(event.currentTarget.open)}
            className="group rounded-2xl border border-border/50 bg-card/40"
          >
            <summary
              id="hub-archived-title"
              className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <span className="flex items-center gap-2">
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
                    archivedOpen && 'rotate-180'
                  )}
                />
                {COPY.archivedTitle}
              </span>
              <span className="text-xs font-medium text-muted-foreground">
                {COPY.archivedCount.replace('{count}', String(archived.length))}
              </span>
            </summary>
            <div className="border-t border-border/50 p-2">
              {archived.length === 0 ? (
                <p className="px-2 py-2 text-xs text-muted-foreground">{COPY.archivedEmpty}</p>
              ) : (
                <ul className="space-y-1">
                  {archived.map((thread) => (
                    <ArchivedThreadRow
                      key={thread.id}
                      thread={thread}
                      label={threadLabel(thread, identity.name, directory)}
                      markVariant={markVariantOf(thread, directory)}
                      restoring={restoringId === thread.id}
                      onRestore={() => void restore(thread)}
                    />
                  ))}
                </ul>
              )}
            </div>
          </details>
        </section>
      )}

      <section aria-labelledby="hub-roster-title" className="space-y-3">
        <h2 id="hub-roster-title" className="text-sm font-bold text-foreground">
          {COPY.rosterTitle}
        </h2>
        {filtered.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border/60 px-4 py-3 text-xs text-muted-foreground">
            {normalizedQuery === ''
              ? COPY.rosterEmpty
              : COPY.searchNoResults.replace('{query}', query.trim())}
          </p>
        ) : (
          groups.map(([division, entries]) => (
            <div key={division} className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                {divisionLabel(division)}
              </h3>
              <ul
                aria-label={`${COPY.rosterAria} — ${divisionLabel(division)}`}
                className="space-y-1.5"
              >
                {entries.map((entry) => (
                  <SpecialistCard
                    key={entry.key}
                    entry={entry}
                    starting={startingKey === entry.key}
                    capReached={capReached}
                    capId="hub-cap"
                    onStart={(target, trigger) => void startSpecialist(target, trigger)}
                  />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <AssistantGrantsView />

      <AssistantAuditView />

      <nav aria-label={COPY.sectionsAria} className="flex flex-col gap-2.5">
        <HomeRow
          href="/account/memory"
          icon={Brain}
          title={COPY.memoryTitle}
          body={COPY.memoryBody}
        />
        <HomeRow href="/coding" icon={Cpu} title={COPY.codingTitle} body={COPY.codingBody} />
      </nav>

      {identityOpen && (
        <SpecialistIdentityDialog
          open
          onOpenChange={(next) => {
            if (!next) setIdentityOpen(false);
          }}
          assistantKey={ASSISTANT_KEY_DEFAULT}
          displayName={identity.name}
          onSaved={onIdentitySaved}
        />
      )}

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

function GeneralCard({
  identity,
  showAvatar,
  starting,
  onEdit,
  onOpen,
  onImageError,
}: {
  identity: AssistantIdentity;
  showAvatar: boolean;
  starting: boolean;
  onEdit: () => void;
  onOpen: () => void;
  onImageError: () => void;
}) {
  return (
    <section
      aria-labelledby="hub-general-name"
      className="flex flex-col gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:flex-row sm:items-center"
    >
      <button
        type="button"
        data-visual="assistant-avatar"
        onClick={onEdit}
        aria-label={COPY.faceLabel.replace('{name}', identity.name)}
        className="group relative size-20 shrink-0 rounded-full transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span className="relative flex size-full items-center justify-center overflow-hidden rounded-full border border-primary/20 bg-primary/10 p-[2px]">
          <AssistantOrb className="size-full" />
          {showAvatar && (
            <Image
              src={identity.avatarUrl!}
              alt=""
              width={80}
              height={80}
              unoptimized
              onError={onImageError}
              className="absolute inset-0 size-full object-cover"
            />
          )}
        </span>
        <span className="absolute -bottom-0.5 -inset-e-0.5 flex size-5 items-center justify-center rounded-full border border-selected/20 bg-selected text-selected-foreground shadow-sm transition-transform duration-200 group-hover:scale-110">
          <Camera className="size-3" aria-hidden="true" />
        </span>
      </button>

      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{COPY.generalRole}</p>
        <div className="flex items-center gap-1.5">
          <h2
            id="hub-general-name"
            className="min-w-0 truncate text-lg font-bold tracking-tight text-foreground"
          >
            {identity.name}
          </h2>
          <button
            type="button"
            onClick={onEdit}
            aria-label={`${COPY.generalEdit}: ${identity.name}`}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-card/60 text-foreground transition-safe hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          >
            <Pencil className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <p className="text-xs text-muted-foreground">{COPY.generalBody}</p>
      </div>

      <button
        type="button"
        data-specialist-key={ASSISTANT_KEY_DEFAULT}
        onClick={onOpen}
        disabled={starting}
        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-bold text-primary transition-safe hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-70"
      >
        {starting ? (
          <>
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
            {COPY.loading}
          </>
        ) : (
          <>
            <ArrowUpLeft aria-hidden="true" className="size-3.5" />
            {COPY.openThread}
          </>
        )}
      </button>
    </section>
  );
}

function LiveThreadRow({
  thread,
  label,
  markVariant,
}: {
  thread: ChatConversationSummary;
  label: string;
  markVariant: number;
}) {
  const phase = phaseOf(thread);
  return (
    <li>
      <Link
        href={`/chats/${thread.id}`}
        className="flex items-center gap-3 rounded-2xl border border-border/50 bg-card/60 px-3.5 py-2.5 transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
      >
        {thread.specialistKey ? (
          <SpecialistMark variant={markVariant} name={label} />
        ) : (
          <AssistantMark className="size-9" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-foreground">{label}</span>
          <span
            className={cn(
              'mt-0.5 block truncate text-xs',
              phase ? 'font-medium text-primary' : 'text-muted-foreground/80'
            )}
          >
            {phase ?? previewOf(thread, label)}
          </span>
        </span>
        {thread.unreadCount > 0 && (
          <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-selected px-1.5 text-[10px] font-bold leading-none text-selected-foreground">
            {thread.unreadCount > 99 ? CHATS_LIST_COPY.unreadOverflow : thread.unreadCount}
          </span>
        )}
      </Link>
    </li>
  );
}

function ArchivedThreadRow({
  thread,
  label,
  markVariant,
  restoring,
  onRestore,
}: {
  thread: ChatConversationSummary;
  label: string;
  markVariant: number;
  restoring: boolean;
  onRestore: () => void;
}) {
  return (
    <li className="flex items-center gap-2 rounded-xl border border-border/40 bg-background/60 px-2.5 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {thread.specialistKey ? (
          <SpecialistMark variant={markVariant} name={label} className="size-8" />
        ) : (
          <AssistantMark className="size-8" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-foreground">{label}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground/80">
            {previewOf(thread, label)}
          </span>
        </span>
      </div>
      <Button
        type="button"
        variant="ghost"
        onClick={onRestore}
        disabled={restoring}
        className="h-8 shrink-0 rounded-lg px-2.5 text-xs font-bold text-primary hover:bg-primary/10"
      >
        {restoring ? (
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        ) : (
          COPY.restoreThread
        )}
      </Button>
    </li>
  );
}

function HomeRow({
  href,
  icon: Icon,
  title,
  body,
}: {
  href: string;
  icon: typeof Pencil;
  title: string;
  body: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'group flex items-start gap-3 rounded-2xl border border-border/50 bg-card/60 px-4 py-3.5',
        'text-start transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <span className="min-w-0 space-y-1">
        <span className="block truncate text-sm font-bold text-foreground sm:text-base">
          {title}
        </span>
        <span className="block text-xs text-muted-foreground">{body}</span>
      </span>
    </Link>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label={COPY.loading}>
      <div className="h-16 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
      <div className="h-28 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
      <div className="h-36 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
      <div className="h-16 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
      <div className="h-16 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
    </div>
  );
}
