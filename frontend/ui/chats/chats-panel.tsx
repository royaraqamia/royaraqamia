'use client';

import { memo, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Camera,
  Check,
  MapPin,
  MessagesSquare,
  Mic,
  Paperclip,
  Play,
  X,
  type LucideIcon,
} from 'lucide-react';

import { useChatThreads, type ChatThreadsState } from '@/frontend/state/chats/use-chat-threads';
import { useChatPresenceList } from '@/frontend/state/chats/use-chat-presence-list';
import { useAssistantPhase } from '@/frontend/state/chats/assistant-turn';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { accountGate, accountScreen } from '@/frontend/state/account-screen';
import { useSession } from '@/frontend/state/session-provider';
import { useOnlineStatus } from '@/frontend/state/use-online-status';
import { ASSISTANT_DEFAULT_VOICE } from '@/shared/contracts/assistant-identity-constants';
import {
  useAssistantIdentities,
  useAssistantIdentity,
} from '@/frontend/state/assistant-identity-cache';
import { assistantNameIn, assistantNameOr } from '@/frontend/ui/assistant/assistant-name';
import { identityUserId } from '@/frontend/shared/local-store/identity';
import { cn } from '@/frontend/shared/cn';
import { Button } from '@/frontend/ui/primitives/button';
import { PresenceAvatar } from '@/frontend/ui/shared/presence-avatar';
import { LoadingList } from '@/frontend/ui/shared/loading-skeletons';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { AssistantMark } from './assistant-mark';
import { assistantOnlineLabels } from './last-seen-labels';
import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';
import { assistantPhaseText } from './assistant-phase';
import { PresenceIndicator } from './presence-indicator';
import { CHATS_LIST_COPY } from './chats-panel-copy';
import {
  lastLinePreview,
  draftPreview,
  type ChatPreview,
  type ChatPreviewKind,
} from './chat-preview';
import { agentThreadGroups, chatRowIdentity, chatsSections } from './chats-rows';
import { chatTimeAgo } from './chats-time';
import { SpecialistMark } from './specialist-mark';
import type { ChatConversationSummary, ChatPresenceState } from '@/shared/contracts/chat';

/**
 * The Chats destination: the caller's threads and the requests that wait on them.
 * A conversation with a person starts on that person's profile (#1860), so this
 * list no longer leads with a member search; it leads with the assistant and the
 * threads the member already has.
 *
 * It left the notification centre's tabs in ADR-0244 and is now the `/chats`
 * page the bar opens, so the list owns its guest state: a signed-out visitor gets
 * the sign-in prompt in place, and signing in returns to `/chats`.
 *
 * It renders inside the page's frame, so it owns no `<main>`.
 *
 * The assistant's row is drawn only while this member has no assistant thread
 * yet, and it is offered like any other row: every plan has an allowance, a small
 * free one and the paid day beside it (#1456), so there is no lock to draw. The
 * thread itself says when a spent day returns.
 */
/**
 * The panel can be handed the page's one Chats list. A surface that already holds
 * the rows (a page that also reads the badge) passes them in; a second hook call
 * would open the store, fetch and subscribe a second time at tap time.
 */
export function ChatsPanel({ chats }: { chats?: ChatThreadsState }) {
  const { user, isLoading } = useSession();

  // The session check answers before the guest question (#2139): a member whose
  // check is still running gets the list's skeleton, never "sign in".
  const gate = accountGate({ isLoading, userId: user?.id ?? null });

  if (gate === 'loading') {
    return <LoadingList data-local-store-skeleton="" label={CHATS_LIST_COPY.loading} rows={4} />;
  }
  if (gate === 'guest') return <ChatsGuest />;
  return chats ? <ChatsPanelView chats={chats} /> : <ChatsPanelConnected />;
}

/** The signed-out face of the destination, in the list's own words. */
function ChatsGuest() {
  return (
    <div
      data-visual="chats-guest"
      className="flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-card/60 px-4 py-14 text-center shadow-xs"
    >
      <div className="mb-3 rounded-full border border-border/40 bg-muted/60 p-3.5 text-muted-foreground/80 shadow-inner">
        <MessagesSquare size={24} />
      </div>
      <p className="text-sm font-bold text-foreground">{CHATS_LIST_COPY.signInTitle}</p>
      <SignInCta href={`/auth/login?redirect=${encodeURIComponent('/chats')}`} className="mt-4" />
    </div>
  );
}

function ChatsPanelConnected() {
  const { identity } = useLocalIdentity();
  const chats = useChatThreads(true, identity);
  return <ChatsPanelView chats={chats} />;
}

function ChatsPanelView({ chats }: { chats: ChatThreadsState }) {
  const router = useRouter();
  // The store is partitioned by identity, resolved before the session answers
  // (#493), so the tab paints the rows this device already holds (#1033).
  const { identity } = useLocalIdentity();
  const {
    user,
    isLoading: isSessionLoading,
    assistantName,
    assistantAvatarUrl,
    assistantVoice,
  } = useSession();
  const identities = useAssistantIdentities();
  const { threads, answered, error, refresh, respond, nextCursor, loadMore } = chats;
  // The list's own first-paint order (#2139): the session's wait, the read's
  // failure with nothing to paint, the read's empty answer, then rows. `answered`
  // is what keeps "no conversations" unreachable while the read is still out.
  const screen = accountScreen({
    session: { isLoading: isSessionLoading, userId: user?.id ?? null },
    read: { data: answered ? threads : null, failed: Boolean(error) && !answered },
  });
  // The dot comes from the row's own Realtime channel; the list is read once on
  // open and once per page step, never on a timer (#1803). Only the rows in or
  // near the viewport join one (#2262).
  const { presence, observe } = useChatPresenceList(threads, identityUserId(identity));
  const online = useOnlineStatus();
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [answering, setAnswering] = useState<{
    thread: ChatConversationSummary;
    choice: 'accept' | 'decline';
  } | null>(null);
  const [isAnswering, setIsAnswering] = useState(false);

  /**
   * The rows, split once per list read rather than once per presence tick. A
   * peer typing updates the presence map, and the panel has no reason to walk
   * the threads again for that: `threads` is the only input, and it changes
   * when the list is re-read (#2303).
   */
  const pending = useMemo(
    () =>
      threads.filter(
        (thread) =>
          thread.kind !== 'group' &&
          (thread.myStatus === 'requested' || thread.myStatus === 'invited')
      ),
    [threads]
  );
  /**
   * The general assistant is the one agent thread with no specialist key, and
   * it is the list's first row, always: it is what the product is sold on, and
   * leaving it to `last_message_at` buried it under every newer conversation.
   * A specialist is a different assistant, so it is ordered with everybody else
   * by recency rather than pinned (#2011). The rule lives in `chats-rows.ts` so
   * the app can be held against it (#2013).
   */
  const { assistant, open } = useMemo(() => chatsSections(threads), [threads]);
  const hasAssistant = assistant !== null;
  const agentGroups = useMemo(
    () => agentThreadGroups(threads, assistantName ?? ''),
    [threads, assistantName]
  );
  const openThreads = useMemo(() => open.filter((thread) => thread.kind !== 'agent'), [open]);

  /** A draft writes no row until its first message (ADR-0113's amendment). */
  function openAssistant() {
    try {
      router.push('/chats/new');
    } catch {
      setFailure(CHATS_LIST_COPY.assistantFailed);
    }
  }

  async function answer(id: string, choice: 'accept' | 'decline') {
    setIsAnswering(true);
    setFailure(await respond(id, choice));
    setIsAnswering(false);
    setAnswering(null);
  }

  /** One page step, bounded by the cursor the server handed back. */
  async function more() {
    setLoadingMore(true);
    try {
      await loadMore();
    } finally {
      setLoadingMore(false);
    }
  }

  // The failure face is for a tab with nothing to show (#1033): a list the
  // device already holds stays on screen while the read is retried behind it.
  if (screen === 'failed') {
    return (
      <ReadFailureNotice
        failure={toReadFailure(error, CHATS_LIST_COPY.listError)}
        variant="block"
        onRetry={() => void refresh()}
      />
    );
  }

  if (screen === 'loading') {
    return <LoadingList data-local-store-skeleton="" label={CHATS_LIST_COPY.loading} rows={4} />;
  }

  return (
    <div className="space-y-4">
      {failure && (
        <p
          role="alert"
          className="rounded-xl bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
        >
          {failure}
        </p>
      )}

      {!hasAssistant && (
        <button
          type="button"
          onClick={openAssistant}
          onPointerEnter={() => router.prefetch('/chats/new')}
          onFocus={() => router.prefetch('/chats/new')}
          className="flex w-full items-center gap-3.5 rounded-2xl border border-border/70 bg-card/60 px-4 py-3.5 text-start shadow-xs transition-safe hover:bg-muted/50"
        >
          <AssistantMark
            className="size-9"
            avatarUrl={identities.default?.avatarUrl ?? assistantAvatarUrl}
            online
            onlineLabel={assistantOnlineLabels(assistantVoice).assistantOnline}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-foreground">
              {assistantNameIn(CHATS_LIST_COPY.assistantTitle, assistantName)}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground/80">
              {CHATS_LIST_COPY.assistantBody}
            </span>
          </span>
        </button>
      )}

      {agentGroups.length > 0 || openThreads.length > 0 ? (
        <>
          <div className="space-y-2.5">
            {agentGroups.map((group) => (
              <details
                key={group.key ?? 'general'}
                open={group.general}
                className="overflow-hidden rounded-2xl border border-border/70 bg-card/60 shadow-xs"
              >
                {/*
                  The header is section chrome, not a row: a muted band, a quieter
                  label and a count chip keep it distinct from the conversation
                  rows below it, which stay on the card surface with hairlines.
                */}
                <summary
                  data-visual="chat-group-header"
                  className="flex cursor-pointer list-none items-center justify-between gap-3 border-b border-border/50 bg-muted/40 px-4 py-3 transition-safe hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {group.general ? (
                      <AssistantMark
                        className="size-8"
                        avatarUrl={identities.default?.avatarUrl ?? assistantAvatarUrl}
                        online
                        onlineLabel={assistantOnlineLabels(assistantVoice).assistantOnline}
                      />
                    ) : (
                      <SpecialistMark
                        variant={group.threads[0]?.specialistMarkVariant ?? 1}
                        name={group.label}
                        avatarUrl={group.key ? identities[group.key]?.avatarUrl : null}
                        className="size-8"
                        online
                        onlineLabel={assistantOnlineLabels(assistantVoice).assistantOnline}
                      />
                    )}
                    <span className="truncate text-xs font-bold tracking-wide text-muted-foreground">
                      {group.label}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full border border-border/60 bg-card/80 px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                    {CHATS_LIST_COPY.threadCount.replace('{count}', String(group.threads.length))}
                  </span>
                </summary>
                <ul className="divide-y divide-border/40 bg-card/60">
                  {group.threads.map((thread) => (
                    <ThreadRow
                      key={thread.id}
                      thread={thread}
                      presence={presence[thread.id] ?? null}
                      online={online}
                      rowRef={thread.kind === 'direct' ? observe(thread.id) : undefined}
                    />
                  ))}
                </ul>
              </details>
            ))}
          </div>
          {openThreads.length > 0 && (
            <ul className="divide-y divide-border/40 overflow-hidden rounded-2xl border border-border/70 bg-card/60 shadow-xs">
              {openThreads.map((thread) => (
                <ThreadRow
                  key={thread.id}
                  thread={thread}
                  presence={presence[thread.id] ?? null}
                  online={online}
                  rowRef={thread.kind === 'direct' ? observe(thread.id) : undefined}
                />
              ))}
            </ul>
          )}
          {nextCursor ? (
            <button
              type="button"
              data-visual="chats-load-more"
              onClick={() => void more()}
              disabled={loadingMore}
              className="mx-auto block rounded-xl border border-border/70 px-4 py-2 text-xs font-medium text-primary transition-safe hover:bg-primary/10 disabled:opacity-60"
            >
              {CHATS_LIST_COPY.loadMore}
            </button>
          ) : null}
        </>
      ) : screen === 'empty' ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-card/60 px-4 py-14 text-center shadow-xs">
          <div className="mb-3 rounded-full border border-border/40 bg-muted/60 p-3.5 text-muted-foreground/80 shadow-inner">
            <MessagesSquare size={24} />
          </div>
          <p className="text-sm font-bold text-foreground">{CHATS_LIST_COPY.emptyTitle}</p>
          <p className="mt-1 text-xs text-muted-foreground/70">{CHATS_LIST_COPY.emptyBody}</p>
        </div>
      ) : null}

      {pending.length > 0 && (
        <section aria-label={CHATS_LIST_COPY.requestsLabel} className="space-y-2">
          {pending.map((thread) => (
            <div
              key={thread.id}
              className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3"
            >
              <ThreadIdentity thread={thread} presence={null} />
              <div className="mt-3 flex items-center gap-2">
                <Button
                  type="button"
                  variant="hero"
                  size="sm"
                  onClick={() => setAnswering({ thread, choice: 'accept' })}
                >
                  <Check size={16} aria-hidden="true" />
                  {CHATS_LIST_COPY.accept}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAnswering({ thread, choice: 'decline' })}
                >
                  <X size={16} aria-hidden="true" />
                  {CHATS_LIST_COPY.decline}
                </Button>
              </div>
            </div>
          ))}
        </section>
      )}

      {answering && (
        <ConfirmDialog
          open
          title={
            answering.choice === 'accept'
              ? CHATS_LIST_COPY.confirmAcceptTitle
              : CHATS_LIST_COPY.confirmDeclineTitle
          }
          message={
            answering.choice === 'accept'
              ? CHATS_LIST_COPY.acceptDirectMessage.replace('{title}', answering.thread.title)
              : CHATS_LIST_COPY.declineDirectMessage
          }
          confirmLabel={
            answering.choice === 'accept' ? CHATS_LIST_COPY.accept : CHATS_LIST_COPY.decline
          }
          cancelLabel={CHATS_LIST_COPY.cancel}
          isConfirming={isAnswering}
          variant={answering.choice === 'accept' ? 'default' : 'danger'}
          onCancel={() => setAnswering(null)}
          onConfirm={() => void answer(answering.thread.id, answering.choice)}
        />
      )}
    </div>
  );
}

interface ThreadRowProps {
  thread: ChatConversationSummary;
  /** What the peer is doing, or null when the row shows its last line. */
  presence: ChatPresenceState | null;
  /** A cached phase is not a live fact while the device is offline. */
  online: boolean;
  pinned?: boolean;
  /** The element the list watches to decide whether this row joins its topic (#2262). */
  rowRef?: (node: HTMLElement | null) => void;
}

/**
 * What React compares before redrawing a row.
 *
 * A peer row draws only what its props hold, so identical props mean nothing new
 * on screen and the tick is skipped whole. An agent row is different: its live
 * turn (`useAssistantPhase`) is a subscription inside the row, not a prop, and
 * the parent render is the only signal it gets — so it redraws, and there are
 * only ever a handful of them (#2303).
 */
function sameRow(prev: ThreadRowProps, next: ThreadRowProps): boolean {
  if (next.thread.kind === 'agent') return false;
  return (
    prev.thread === next.thread &&
    prev.presence === next.presence &&
    prev.online === next.online &&
    prev.pinned === next.pinned &&
    prev.rowRef === next.rowRef
  );
}

/**
 * One row of the list, shared by the pinned assistant row and every open thread,
 * so the two cannot drift apart. `pinned` is the assistant's tile: same row, its
 * own surface, and it always sits above the requests and the open threads.
 *
 * Memoized because presence is a stream: a peer typing updates the list's map and
 * re-renders the panel, and only that peer's row has anything new to draw (#2303).
 */
const ThreadRow = memo(function ThreadRow({
  thread,
  presence,
  online,
  pinned = false,
  rowRef,
}: ThreadRowProps) {
  /**
   * The thread is per request (its address names a conversation), so the full
   * route is fetched on intent rather than for every row in the viewport: one
   * pointer or focus turns the link's own prefetch on, and the tap then finds it
   * in the router's cache. `staleTimes.dynamic` keeps it there for two minutes.
   */
  const [prefetch, setPrefetch] = useState(false);

  return (
    <li
      ref={rowRef}
      className={cn('transition-safe', pinned ? 'hover:bg-primary/10' : 'hover:bg-muted/50')}
    >
      <Link
        href={`/chats/${thread.id}`}
        prefetch={prefetch}
        onPointerEnter={() => setPrefetch(true)}
        onPointerDown={() => setPrefetch(true)}
        onFocus={() => setPrefetch(true)}
        className="flex items-start gap-3.5 px-4 py-3.5 focus-visible:bg-accent/80 focus-visible:outline-none"
      >
        <ThreadIdentity thread={thread} presence={presence} online={online} />
        <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
          {thread.lastMessageAt ? (
            <span data-visual="chat-row-time" className="text-fluid-xs font-medium text-metadata">
              {chatTimeAgo(thread.lastMessageAt)}
            </span>
          ) : null}
          {thread.unreadCount > 0 ? (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-selected px-1.5 text-[10px] font-bold leading-none text-selected-foreground">
              {thread.unreadCount > 99 ? CHATS_LIST_COPY.unreadOverflow : thread.unreadCount}
            </span>
          ) : null}
        </div>
      </Link>
    </li>
  );
}, sameRow);

function ThreadIdentity({
  thread,
  presence,
  online = true,
}: {
  thread: ChatConversationSummary;
  presence: ChatPresenceState | null;
  online?: boolean;
}) {
  const { assistantName, assistantAvatarUrl, assistantVoice } = useSession();
  const specialistIdentity = useAssistantIdentity(thread.specialistKey);
  const isAgent = thread.kind === 'agent';
  /**
   * The general assistant's name is the member's own; a specialist's title was
   * written once by the service from the catalogue key, so the row reads it
   * rather than inventing a second name (#2011). A row whose catalogue entry
   * has retired still has its stored title, which is why it is never empty. The
   * mark's variant and scope are the catalogue's, projected through the row
   * rather than fetched again (#2013).
   */
  const { label, markVariant, markName, scope, serverPhase } = chatRowIdentity(
    thread,
    assistantNameOr(assistantName)
  );
  /**
   * An assistant thread's live line is the member's own turn, which may still be
   * running after they backed out of the thread. This device's live phase is the
   * freshest; when it has none, the server's projected `turnPhase` says whether
   * the turn is queued or being answered, so a reload or another device still
   * shows it. A real member's state arrives on the presence stream. One slot, so
   * a row never grows a second line while it happens.
   */
  const livePhase = useAssistantPhase(isAgent ? thread.id : null);
  const agentVoice = thread.specialistKey
    ? (specialistIdentity?.voice ?? ASSISTANT_DEFAULT_VOICE)
    : assistantVoice;
  // A cached phase is not a live fact while offline; once the connection is
  // back the list refresh and the live registry paint the truth again.
  const phase = online ? (livePhase ?? serverPhase) : null;
  const indicator = isAgent
    ? (assistantPhaseText(phase, agentVoice) ??
      ((thread.openActions ?? 0) > 0 ? ASSISTANT_PANEL_COPY.needsYou : null))
    : presenceText(presence);

  const onlineLabel = assistantOnlineLabels(assistantVoice).assistantOnline;

  return (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      {isAgent ? (
        markVariant !== null ? (
          <SpecialistMark
            variant={markVariant}
            name={markName}
            avatarUrl={specialistIdentity?.avatarUrl}
            online
            onlineLabel={onlineLabel}
          />
        ) : (
          <AssistantMark
            className="size-9"
            avatarUrl={assistantAvatarUrl}
            online
            onlineLabel={onlineLabel}
          />
        )
      ) : (
        <PresenceAvatar
          name={label}
          avatarUrl={thread.counterpart?.avatarUrl ?? null}
          size="sm"
          ring={false}
          lastSeenAt={thread.counterpart?.lastSeenAt ?? null}
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm font-bold text-foreground">
          <span className="min-w-0 truncate">{label}</span>
          {scope ? (
            <span
              className={
                scope === 'acts'
                  ? 'shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary'
                  : 'shrink-0 rounded-full border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground'
              }
            >
              {scope === 'acts' ? CHATS_LIST_COPY.actsBadge : CHATS_LIST_COPY.advisesBadge}
            </span>
          ) : isAgent ? (
            <span className="shrink-0 rounded-full border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
              {CHATS_LIST_COPY.generalBadge}
            </span>
          ) : null}
        </p>
        {thread.myStatus === 'requested' || thread.myStatus === 'invited' ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground/80">
            {CHATS_LIST_COPY.requestDirect}
          </p>
        ) : thread.status === 'declined' ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground/80">
            {CHATS_LIST_COPY.declinedLabel}
          </p>
        ) : indicator ? (
          <PresenceIndicator label={indicator} className="mt-0.5 text-xs" />
        ) : thread.myDraft &&
          (thread.myDraft.body.trim() || (thread.myDraft.attachmentMimeTypes?.length ?? 0) > 0) ? (
          <PreviewLine preview={draftPreview(thread.myDraft)} />
        ) : (
          <PreviewLine preview={lastLinePreview(thread.lastMessage)} />
        )}
      </div>
    </div>
  );
}

/** The live sentence a peer's state draws, in the list's own words (#819). */
function presenceText(state: ChatPresenceState | null): string | null {
  if (!state) return null;
  return state === 'recording' ? CHATS_LIST_COPY.recordingNow : CHATS_LIST_COPY.typingNow;
}

/** The glyph the row draws for a last line that is not plain text. */
const PREVIEW_ICONS: Record<ChatPreviewKind, LucideIcon> = {
  image: Camera,
  video: Play,
  voice: Mic,
  audio: Mic,
  file: Paperclip,
  mixed: Paperclip,
  location: MapPin,
  drawing: Camera,
};

function PreviewLine({ preview }: { preview: ChatPreview }) {
  const Icon = preview.kind ? PREVIEW_ICONS[preview.kind] : null;
  return (
    <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground/80">
      {preview.draft ? (
        <span className="shrink-0 font-medium text-primary">{CHATS_LIST_COPY.draftLabel}</span>
      ) : null}
      {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
      <span className="truncate">{preview.text}</span>
    </p>
  );
}
