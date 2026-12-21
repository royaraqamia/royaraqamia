'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowDown, Check, CircleAlert, Copy, Forward, Pencil, Trash } from 'lucide-react';

import type { ChatMessageState } from '@/frontend/api/chats/local-store';
import { pendingIsStored } from '@/frontend/state/chats/pending-turn';
import { onChatAudioFocus } from '@/frontend/state/chats/chat-audio-focus';
import type { ChatAssistantState } from '@/frontend/state/chats/use-chat-assistant';
import { cn } from '@/frontend/shared/cn';
import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';
import { ActionCard, type ActionCardLabels } from './chat-agent-action-card';
import { ChatAttachmentPreview } from './chat-attachment-preview';
import { ChatBody } from './chat-body';

/**
 * A shared point is rare in a thread, and the card, its URL building and the
 * alert that names a failed map are bytes every chat screen would otherwise pay
 * for on its first paint. The chunk is fetched when a line actually carries one.
 */
const ChatLocationCard = dynamic(
  () => import('./chat-location-card').then((module) => ({ default: module.ChatLocationCard })),
  { ssr: false }
);
import { assistantPhaseText } from './assistant-phase';
import { PresenceIndicator } from './presence-indicator';
import { CHAT_THREAD_COPY } from './chat-thread-copy';
import { chatTimeAgo } from './chats-time';
import { WebSources } from './web-sources';
import { AssistantVisual } from './assistant-visual';
import { AssistantMedia } from './assistant-media';
import type { InlineTransferState } from './chat-inline-actions';
import { fileViewerKind } from '@/shared/contracts/file-viewer';
import { PublishArtifactAction } from '@/frontend/ui/community/publish-artifact-action';
import { DismissThenNavigateLink } from '@/frontend/ui/shared/dismiss-then-navigate';
import { CHAT_FORWARD_COPY } from './chat-forward-copy';
import { readReceiptOf, type ChatReadReceipt } from './read-receipt';
import { formatDaySeparator, isNewDay } from './thread-days';
import { canEditChatMessage, chatAttachmentIsVoiceNote } from '@/shared/contracts/chat-constants';
import type { ChatAttachment, ChatMessage, ChatThread } from '@/shared/contracts/chat';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import { chatMediaList } from '@/shared/contracts/chat-media-constants';
import type { ChatMedia } from '@/shared/contracts/chat-media';

/** The proposal card's words: one copy source for the page and the app (#1182). */
const ACTION_LABELS: ActionCardLabels = {
  confirm: ASSISTANT_PANEL_COPY.actionConfirm,
  reject: ASSISTANT_PANEL_COPY.actionReject,
  proposed: ASSISTANT_PANEL_COPY.actionStatusProposed,
  confirmed: ASSISTANT_PANEL_COPY.actionStatusConfirmed,
  rejected: ASSISTANT_PANEL_COPY.actionStatusRejected,
  applied: ASSISTANT_PANEL_COPY.actionStatusApplied,
  failed: ASSISTANT_PANEL_COPY.actionStatusFailed,
  undone: ASSISTANT_PANEL_COPY.actionStatusUndone,
  adminMark: ASSISTANT_PANEL_COPY.actionAdminMark,
  grant: ASSISTANT_PANEL_COPY.actionGrant,
  granted: ASSISTANT_PANEL_COPY.actionGranted,
  grantFailed: ASSISTANT_PANEL_COPY.actionGrantFailed,
};

/**
 * One conversation, drawn the same way wherever it is read (#1562).
 *
 * The screen at `/chats/<id>` and the floating assistant panel (ADR-0143) are
 * two doors into one thread, so they are one list: the rows, the days between
 * them, the older page above them, the line still on its way, the answer being
 * written and what the turn read are all here. A surface owns only its frame —
 * the scroller's classes, the introduction above an empty list, and the composer
 * below it.
 *
 * The scroll contract is part of the list, not of either screen, because it is
 * the thing the two screens would otherwise disagree about. A line that arrives,
 * a stream that grows or a pending turn pins the list to the bottom **only while
 * the reader is already there**; an older page prepends above the reader and
 * keeps the line they were reading where it was. Before #1562 the thread walked
 * to the bottom on every length change, so its own «تحميل الأقدم» jumped back to
 * the newest line on any thread longer than one page.
 */
export interface ChatMessageListProps {
  thread: ChatThread;
  messages: ChatMessage[];
  /** The surface's own answer to "is this line mine?" — a row and a member id. */
  isMine: (message: ChatMessage) => boolean;
  /** The assistant's proposals, drawn under the lines they belong to (#818). */
  actions: ChatAgentAction[];
  /**
   * The tier-1 tools this member may grant now, and the ones already granted
   * (ADR-0180, decision 2). Both come from the server's own answer, so a tier-2
   * or tier-3 card can never draw the control.
   */
  grantableTools?: ReadonlySet<string>;
  grantedTools?: ReadonlySet<string>;
  /** Grant one tool from its applied card: `null` when done, else the refusal. */
  onGrant?: (toolId: string) => Promise<string | null>;
  /** The turn in flight: its phase, its streaming text and its pending question. */
  assistant: ChatAssistantState;
  /**
   * A direct thread's live peer state, drawn in the log above the composer. The
   * assistant's own turn already has its line here, so only a peer passes this.
   */
  peerPresence?: string | null;
  /** The lines the device still owes the server, keyed by client id (#1033). */
  pending: Record<string, ChatMessageState>;
  hasOlder: boolean;
  onLoadOlder: () => Promise<void>;
  onRetry: () => void;
  onResolve: (actionId: string, answer: 'confirm' | 'reject') => Promise<string | null>;
  /** The pencil hands the settled line to the surface's composer. */
  onEditStart: (message: ChatMessage) => void;
  onDelete: (id: string) => void;
  onDownload: (attachment: ChatAttachment) => void;
  /** A tap on a file opens the shared in-app viewer instead of another app. */
  onOpen?: (attachment: ChatAttachment) => void;
  /** A tap on generated media joins the same thread gallery (#2227). */
  onOpenMedia?: (media: ChatMedia) => void;
  resolveAttachmentUrl: (attachment: ChatAttachment) => Promise<string | null>;
  /** Optional empty-state slot kept for surfaces that choose to draw one. */
  intro?: ReactNode;
  /** Open the forward dialog for one whole message (single-message fast path). */
  onForwardMessage?: (message: ChatMessage) => void;
  /** Multi-select state: long-press or the footer's forward control enters it. */
  selectionMode?: boolean;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  /** Enter selection mode from a long-press on one message. */
  onSelectMessage?: (id: string) => void;
  /** Scroll/highlight the line a card belongs to. */
  onJumpToMessage?: (messageId: string) => void;
  /** Resolve generated media through the private device media cache first. */
  resolveMediaUrl?: (media: ChatMedia) => Promise<string | null>;
  /** Save/download one generated media descriptor. */
  onDownloadMedia?: (media: ChatMedia) => void;
  /** A cached thread painted offline: reading and copying stay, edits wait for the network. */
  readOnly?: boolean;
  /** The scroller's own frame: each surface decides how much of it it owns. */
  className?: string;
  contentClassName?: string;
  /**
   * A screen reader announces the newest answer as it lands. The list owns the
   * contract and is live unless a surface says otherwise, so a door added later
   * cannot be silent by omission; the surface that already speaks opts out.
   */
  live?: boolean;
  /** What a line with no words says. The assistant's panel names it; a thread does not. */
  attachmentOnlyLabel?: string;
  /** The surface is an overlay that closes before a handle in a line navigates. */
  dismissOnNavigate?: () => void;
  /**
   * The reader's anchor, handed to the surface that also owns the thread's
   * reads: a new line may be read at once while the reader is at the bottom, and
   * coalesced when they are reading further up (#2262).
   */
  atBottom?: RefObject<boolean>;
  /**
   * A line the address asks to show (`?message=`), or one the floating player
   * just asked for. The list scrolls it into view once and stops there.
   */
  focusMessageId?: string | null;
}

export function ChatMessageList({
  thread,
  messages,
  isMine,
  actions,
  grantableTools,
  grantedTools,
  onGrant,
  assistant,
  peerPresence,
  pending,
  hasOlder,
  onLoadOlder,
  onRetry,
  onResolve,
  onEditStart,
  onDelete,
  onDownload,
  onOpen,
  onOpenMedia,
  resolveAttachmentUrl,
  intro,
  onForwardMessage,
  selectionMode = false,
  selectedIds,
  onToggleSelect,
  onSelectMessage,
  onJumpToMessage,
  resolveMediaUrl,
  onDownloadMedia,
  readOnly = false,
  className,
  contentClassName,
  live = true,
  attachmentOnlyLabel,
  dismissOnNavigate,
  atBottom,
  focusMessageId,
}: ChatMessageListProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  /** Whether the reader is at the bottom: only then may a new line move them. */
  const pinnedRef = useRef(true);
  /** The reader is away from the newest line: offer the floating way back. */
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  /** A smooth return is running: its scroll events are not the reader leaving. */
  const jumpingRef = useRef(false);
  /** The line at the top of the list, and the height, from the previous commit. */
  const firstIdRef = useRef<string | null>(null);
  const heightRef = useRef(0);
  const idsRef = useRef<Set<string>>(new Set());
  /** The address's line has been revealed; a second render must not jump back. */
  const focusedRef = useRef<string | null>(null);

  const firstId = messages[0]?.id ?? null;

  // The question the composer painted, drawn until the thread's read carries the
  // stored row (#1541). The list owns both sides of that, so neither screen has
  // to know when the local copy has done its job.
  const pendingTurn =
    assistant.pending && !pendingIsStored(assistant.pending, messages) ? assistant.pending : null;
  const pendingId = pendingTurn?.message.id ?? null;
  const { dismissPending, pendingUrl } = assistant;
  const storedMediaUrls = useMemo(
    () =>
      new Set(messages.flatMap((message) => chatMediaList(message.media).map((item) => item.url))),
    [messages]
  );
  const liveMedia = (assistant.media ?? []).filter((item) => !storedMediaUrls.has(item.url));
  const liveMediaCount = liveMedia.length;

  /**
   * A direct or assistant thread is one-to-one, so either side removes any line
   * for both (ADR-0113 amendment). A group keeps the sender-only rule.
   */
  const canDeleteOthers = thread.kind !== 'group';

  // The stored row arrives: the local copy has done its job (#1541).
  useEffect(() => {
    if (assistant.pending && pendingIsStored(assistant.pending, messages)) dismissPending();
  }, [assistant.pending, messages, dismissPending]);
  /**
   * The one scroll decision, in a layout effect so the correction lands before
   * the frame is painted: an older page above the reader keeps its anchor, and
   * everything else walks to the bottom only when the reader is already there.
   */
  useLayoutEffect(() => {
    const element = scrollerRef.current;
    if (!element) return;

    const previousFirst = firstIdRef.current;
    const previousHeight = heightRef.current;
    const replaced = firstId !== previousFirst && !idsRef.current.has(firstId ?? '');

    if (firstId && previousFirst && replaced && previousHeight > 0) {
      element.scrollTop += element.scrollHeight - previousHeight;
    } else if (pinnedRef.current) {
      element.scrollTop = element.scrollHeight;
    }

    firstIdRef.current = firstId;
    heightRef.current = element.scrollHeight;
    idsRef.current = new Set(messages.map((message) => message.id));
  }, [firstId, messages, assistant.streamingText, liveMediaCount, pendingId, peerPresence]);

  /**
   * Walk to a line the player names, without turning the list into a pinball:
   * the reader is no longer pinned to the bottom, and the line gets one flash so
   * the eye finds it after the scroll.
   */
  const revealMessage = useCallback(
    (messageId: string) => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const target = Array.from(scroller.querySelectorAll<HTMLElement>('[data-chat-message]')).find(
        (element) => element.dataset.chatMessage === messageId
      );
      if (!target) return;

      pinnedRef.current = false;
      if (atBottom) atBottom.current = false;
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      if (typeof target.animate === 'function') {
        target.animate(
          [
            { boxShadow: '0 0 0 3px rgba(139, 92, 246, 0.35)' },
            { boxShadow: '0 0 0 3px rgba(139, 92, 246, 0)' },
          ],
          { duration: 1_600, easing: 'ease-out' }
        );
      }
    },
    [atBottom]
  );

  // A float already on the page asks the mounted list directly; the address
  // covers the case where the list has not mounted yet.
  useEffect(() => onChatAudioFocus(revealMessage), [revealMessage]);

  useEffect(() => {
    if (!focusMessageId || focusedRef.current === focusMessageId) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const found = Array.from(scroller.querySelectorAll<HTMLElement>('[data-chat-message]')).some(
      (element) => element.dataset.chatMessage === focusMessageId
    );
    if (!found) return;
    focusedRef.current = focusMessageId;
    revealMessage(focusMessageId);
  }, [focusMessageId, messages, revealMessage]);

  const actionByMessage = useMemo(() => {
    const byMessage = new Map<string, ChatAgentAction>();
    for (const action of actions) byMessage.set(action.messageId, action);
    return byMessage;
  }, [actions]);
  /**
   * The introduction is the empty conversation's face, not a header: a question
   * already on its way, an answer being written or one that was interrupted is
   * content, and the first screen gives way to it.
   */
  const showIntro =
    messages.length === 0 && !pendingTurn && !assistant.isStreaming && !assistant.interrupted;

  /**
   * The reader left the newest line. The floating button follows the same 96px
   * threshold as the pin, so it is gone the moment the pin is back.
   */
  const handleScroll = useCallback(() => {
    const element = scrollerRef.current;
    if (!element) return;
    const pinned = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
    if (jumpingRef.current) {
      if (!pinned) return;
      jumpingRef.current = false;
    }
    pinnedRef.current = pinned;
    if (atBottom) atBottom.current = pinned;
    setAwayFromLatest(!pinned);
  }, [atBottom]);

  /** Walk back to the newest line, keeping the pin while the smooth scroll runs. */
  const jumpToLatest = useCallback(() => {
    const element = scrollerRef.current;
    if (!element) return;
    jumpingRef.current = true;
    pinnedRef.current = true;
    if (atBottom) atBottom.current = true;
    setAwayFromLatest(false);
    if (typeof element.scrollTo === 'function') {
      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
    } else {
      element.scrollTop = element.scrollHeight;
      jumpingRef.current = false;
    }
  }, [atBottom]);

  /** A gesture during the return takes the wheel: the reader's position wins. */
  const cancelJump = useCallback(() => {
    jumpingRef.current = false;
  }, []);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollerRef}
        data-chat-list
        onScroll={handleScroll}
        onWheel={cancelJump}
        onTouchStart={cancelJump}
        onKeyDown={cancelJump}
        onPointerDown={cancelJump}
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-4 dialog-scrollbar',
          className
        )}
      >
        <div
          role={live ? 'log' : undefined}
          aria-live={live ? 'polite' : undefined}
          aria-busy={live ? assistant.isStreaming : undefined}
          className={cn('flex min-h-full shrink-0 flex-col justify-end gap-2', contentClassName)}
        >
          {hasOlder && (
            <button
              type="button"
              onClick={() => void onLoadOlder()}
              className="mx-auto rounded-lg px-3 py-1 text-xs font-medium text-primary hover:bg-primary/10"
            >
              {CHAT_THREAD_COPY.loadOlder}
            </button>
          )}

          {showIntro && intro
            ? intro
            : messages.map((message, index) => {
                const mine = isMine(message);
                const action = actionByMessage.get(message.id) ?? null;
                return (
                  <div key={message.id} className="flex w-full flex-col gap-2">
                    {isNewDay(messages[index - 1], message) && (
                      <ChatDaySeparator at={message.createdAt} />
                    )}
                    <ChatMessageRow
                      message={message}
                      mine={mine}
                      canDeleteOthers={canDeleteOthers}
                      threadTitle={thread.title}
                      receipt={readReceiptOf(thread, message, mine)}
                      action={action}
                      canGrant={Boolean(action && grantableTools?.has(action.tool))}
                      alreadyGranted={Boolean(action && grantedTools?.has(action.tool))}
                      onGrant={onGrant}
                      /* A line the server has not accepted yet (#1033). */
                      state={message.clientId ? pending[message.clientId] : undefined}
                      onRetry={onRetry}
                      onResolve={onResolve}
                      onEditStart={onEditStart}
                      onDownload={onDownload}
                      onOpen={onOpen}
                      onOpenMedia={onOpenMedia}
                      onForwardMessage={onForwardMessage}
                      selectionMode={selectionMode}
                      selected={selectedIds?.has(message.id) ?? false}
                      onToggleSelect={onToggleSelect}
                      onSelectMessage={onSelectMessage}
                      onJumpToMessage={onJumpToMessage}
                      resolveMediaUrl={resolveMediaUrl}
                      onDownloadMedia={onDownloadMedia}
                      resolveAttachmentUrl={resolveAttachmentUrl}
                      onDelete={onDelete}
                      attachmentOnlyLabel={attachmentOnlyLabel}
                      dismissOnNavigate={dismissOnNavigate}
                      readOnly={readOnly}
                    />
                  </div>
                );
              })}

          {pendingTurn && (
            <div className="flex w-full flex-col gap-2">
              <ChatMessageRow
                message={pendingTurn.message}
                mine
                canDeleteOthers={false}
                threadTitle={thread.title}
                receipt={null}
                action={null}
                /* The composer's own line, until the thread's read has it. */
                state={{
                  status: pendingTurn.status === 'failed' ? 'failed' : 'queued',
                  ...(assistant.error ? { error: assistant.error } : {}),
                }}
                onRetry={assistant.retryPending}
                onResolve={async () => null}
                onEditStart={() => {}}
                onDownload={onDownload}
                onOpen={onOpen}
                onOpenMedia={onOpenMedia}
                onJumpToMessage={onJumpToMessage}
                resolveMediaUrl={resolveMediaUrl}
                onDownloadMedia={onDownloadMedia}
                resolveAttachmentUrl={pendingUrl}
                onDelete={() => undefined}
                attachmentOnlyLabel={attachmentOnlyLabel}
                dismissOnNavigate={dismissOnNavigate}
              />
            </div>
          )}

          {/* The turn's state lives in the list too, where the big assistants put
            it: it appears on the first frame, before the answer has a word, and
            follows each phase until the turn settles. The header keeps its own
            line; this one belongs to the list's log, which already announces a
            turn, so the indicator does not add a second live region (ADR-0173). */}
          {assistant.isStreaming && (
            <div className="flex w-full justify-start">
              <PresenceIndicator
                label={assistantPhaseText(assistant.phase) ?? ASSISTANT_PANEL_COPY.thinking}
                className="max-w-[85%] rounded-2xl rounded-bl-md bg-muted px-3 py-2 text-sm"
                live={false}
              />
            </div>
          )}

          {/* A peer's own line, in the same bubble as the assistant's: the header
            keeps its copy, and the log gets the live sentence where the reader is
            already looking. It is not a second live region (ADR-0173). */}
          {peerPresence && !assistant.isStreaming && (
            <div className="flex w-full justify-start">
              <PresenceIndicator
                label={peerPresence}
                className="max-w-[85%] rounded-2xl rounded-bl-md bg-muted px-3 py-2 text-sm"
                live={false}
              />
            </div>
          )}

          {assistant.isStreaming && assistant.streamingText && (
            <div className="flex w-full flex-col items-start gap-1">
              <div className="max-w-[85%] rounded-2xl rounded-bl-md bg-muted px-3 py-2 text-sm leading-relaxed text-foreground shadow-xs dark:bg-muted/70">
                <p className="whitespace-pre-wrap wrap-anywhere bidi-lines" dir="auto">
                  <ChatBody
                    text={assistant.streamingText}
                    sources={assistant.sources}
                    sourceAnchor="stream"
                    dismissOnNavigate={dismissOnNavigate}
                  />
                </p>
              </div>
              <WebSources
                sources={assistant.sources}
                anchorPrefix="stream"
                readNote={!/\[\d{1,2}\]/.test(assistant.streamingText)}
              />
            </div>
          )}

          {liveMedia.length > 0 ? (
            <div className="max-w-[85%] self-start">
              <AssistantMedia
                media={liveMedia}
                conversationId={thread.id}
                messageId="stream"
                threadTitle={thread.title}
                onOpen={onOpenMedia ? (media) => onOpenMedia(media) : undefined}
                resolveMedia={resolveMediaUrl}
                onDownloadMedia={onDownloadMedia}
                onJump={onJumpToMessage ? () => onJumpToMessage('stream') : undefined}
              />
            </div>
          ) : null}

          {/* A turn that failed after writing something leaves that text on the
            screen, named as unfinished rather than presented as an answer. */}
          {!assistant.isStreaming && assistant.interrupted && (
            <div className="flex w-full flex-col items-start gap-1">
              <div className="max-w-[85%] rounded-2xl rounded-bl-md bg-muted/60 px-3 py-2 text-sm leading-relaxed text-foreground/80">
                <p className="whitespace-pre-wrap wrap-anywhere bidi-lines" dir="auto">
                  <ChatBody text={assistant.interrupted} dismissOnNavigate={dismissOnNavigate} />
                </p>
              </div>
              <p className="text-[11px] italic text-muted-foreground">
                {ASSISTANT_PANEL_COPY.interrupted}
              </p>
            </div>
          )}

          {/* What this turn read, folded under the answer: provenance is what
            explains the answer, not a second live line (#818, ADR-0173). */}
          {assistant.toolsUsed.length > 0 && (
            <details className="text-[11px] text-muted-foreground">
              <summary className="cursor-pointer list-none font-medium">
                {ASSISTANT_PANEL_COPY.provenance}
              </summary>
              <ul className="mt-1 flex flex-col gap-0.5">
                {assistant.toolsUsed.map((line, at) => (
                  <li key={`${at}-${line}`}>· {line}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      {awayFromLatest && (
        <button
          type="button"
          onClick={jumpToLatest}
          aria-label={CHAT_THREAD_COPY.jumpToLatest}
          className="absolute inset-x-0 bottom-3 z-10 mx-auto inline-flex size-10 items-center justify-center rounded-full border border-border/70 bg-card text-foreground shadow-md transition-colors hover:bg-muted focus-ring"
        >
          <ArrowDown className="size-5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * One line of the thread: the member's on the end, نور's on the start.
 *
 * Memoized because a streaming answer re-renders the list on every frame; the
 * message rows themselves do not change while the newest bubble grows, and a
 * long thread must not be re-drawn per token.
 */
export const ChatMessageRow = memo(function ChatMessageRow({
  message,
  mine,
  canDeleteOthers = false,
  threadTitle,
  receipt,
  action,
  canGrant = false,
  alreadyGranted = false,
  onGrant,
  state,
  onRetry,
  onResolve,
  onEditStart,
  onDownload,
  onOpen,
  onOpenMedia,
  onForwardMessage,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onSelectMessage,
  onJumpToMessage,
  resolveMediaUrl,
  onDownloadMedia,
  resolveAttachmentUrl,
  onDelete,
  attachmentOnlyLabel,
  dismissOnNavigate,
  readOnly = false,
}: {
  message: ChatMessage;
  mine: boolean;
  /** A one-to-one thread removes any line for both; a group only its own. */
  canDeleteOthers?: boolean;
  /** The conversation's name, for the bubble's floating player. */
  threadTitle: string;
  /** Who has read this line, or `null` when nobody has reached it yet (#816). */
  receipt: ChatReadReceipt | null;
  /** The assistant's proposal on this line, or `null` (#818). */
  action: ChatAgentAction | null;
  canGrant?: boolean;
  alreadyGranted?: boolean;
  onGrant?: (toolId: string) => Promise<string | null>;
  /** The queue's answer for this line, or undefined once the server has it (#1033). */
  state: ChatMessageState | undefined;
  onRetry: () => void;
  onResolve: (actionId: string, answer: 'confirm' | 'reject') => Promise<string | null>;
  /** The pencil hands the settled line to the surface's composer. */
  onEditStart: (message: ChatMessage) => void;
  onDownload: (attachment: ChatAttachment) => void;
  onOpen?: (attachment: ChatAttachment) => void;
  /** The surface's viewer opens this generated file at its gallery index (#2227). */
  onOpenMedia?: (media: ChatMedia) => void;
  onForwardMessage?: (message: ChatMessage) => void;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onSelectMessage?: (id: string) => void;
  onJumpToMessage?: (messageId: string) => void;
  resolveMediaUrl?: (media: ChatMedia) => Promise<string | null>;
  onDownloadMedia?: (media: ChatMedia) => void;
  /** The bytes a chip reads: the device's copy for a queued line, else the server's. */
  resolveAttachmentUrl: (attachment: ChatAttachment) => Promise<string | null>;
  onDelete: (id: string) => void;
  attachmentOnlyLabel?: string;
  /** The surface is an overlay that closes before a handle in this line navigates. */
  dismissOnNavigate?: () => void;
  /** Offline cache: hide the write actions that would only fail. */
  readOnly?: boolean;
}) {
  const deleted = message.deletedAt !== null;
  const generated = chatMediaList(message.media);
  const transferState: InlineTransferState | undefined =
    state?.status === 'failed' ? 'failed' : state?.status === 'queued' ? 'uploading' : undefined;
  const imageAttachments = message.attachments.filter(
    (attachment) => fileViewerKind(attachment.mimeType, attachment.fileName) === 'image'
  );
  const collage = imageAttachments.length >= 2;
  const otherAttachments = message.attachments.filter(
    (attachment) => !imageAttachments.includes(attachment)
  );
  const albumImages = collage ? imageAttachments.slice(0, 4) : [];
  /** A queued line has no server row yet: nothing can be edited or deleted on it. */
  const settled = state === undefined;
  const forwarded = message.forwarded ?? null;
  const agentContent = message.senderKind === 'agent' || forwarded?.senderKind === 'agent';
  const selectable = !readOnly && !deleted && settled && !action && message.senderKind !== 'system';
  const editable =
    !readOnly &&
    mine &&
    !deleted &&
    settled &&
    !action &&
    !forwarded &&
    canEditChatMessage(message.createdAt);
  /** A one-to-one thread lets either side remove any settled line (ADR-0113). */
  const deletable = !readOnly && !deleted && settled && !action && (mine || canDeleteOthers);
  /**
   * Any settled line with words can be taken out of the thread, whichever side
   * wrote it: a member's own line or نور's answer. A card draws its own sentence
   * instead of the bubble, so it is not copied from here.
   */
  const copyable = !deleted && settled && !action && (message.body?.trim().length ?? 0) > 0;

  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      if (pressTimer.current) clearTimeout(pressTimer.current);
    },
    []
  );

  function clearPress() {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressStart.current = null;
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (selectionMode || !selectable || !onSelectMessage || event.button !== 0) return;
    pressStart.current = { x: event.clientX, y: event.clientY };
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      suppressClick.current = true;
      onSelectMessage(message.id);
      setTimeout(() => {
        suppressClick.current = false;
      }, 800);
    }, 500);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pressStart.current) return;
    if (
      Math.hypot(event.clientX - pressStart.current.x, event.clientY - pressStart.current.y) > 8
    ) {
      clearPress();
    }
  }

  async function copyBody() {
    const body = message.body;
    if (!body) return;
    try {
      await navigator.clipboard.writeText(body);
    } catch {
      return;
    }
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2_000);
  }

  // The server keeps a tombstone for Realtime and replay; the thread draws
  // nothing for it, so a deleted line vanishes for both parties (ADR-0113).
  if (deleted) return null;

  const hasAttachments = message.attachments.length > 0 && !deleted;
  const hasAttachmentContent = Boolean(message.location) || hasAttachments;
  const agentOutput =
    agentContent && Boolean(message.visual || message.hasVisual || generated.length > 0);

  return (
    <div
      data-chat-message={message.id}
      data-selected={selectionMode && selectable ? (selected ? 'true' : 'false') : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onPointerLeave={clearPress}
      onClickCapture={(event) => {
        if (suppressClick.current) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
          return;
        }
        if (!selectionMode || !selectable) return;
        if ((event.target as HTMLElement | null)?.closest('[data-selection-control]')) return;
        event.preventDefault();
        event.stopPropagation();
        onToggleSelect?.(message.id);
      }}
      className={cn(
        'flex w-full flex-col gap-1',
        mine ? 'items-end' : 'items-start',
        selectionMode && selectable && 'cursor-pointer rounded-2xl px-1 py-1 transition-colors',
        selectionMode && selectable && selected && 'bg-primary/5'
      )}
    >
      {forwarded ? (
        <ForwardedHeader forwarded={forwarded} dismissOnNavigate={dismissOnNavigate} />
      ) : null}
      {message.replyTo && !message.replyTo.deletedAt && message.replyTo.body ? (
        <p
          dir="auto"
          className="bidi-lines max-w-[85%] truncate rounded-lg bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground"
        >
          <ChatBody text={message.replyTo.body} dismissOnNavigate={dismissOnNavigate} />
        </p>
      ) : null}

      {action ? (
        <ActionCard
          action={action}
          labels={ACTION_LABELS}
          onResolve={onResolve}
          canGrant={canGrant}
          alreadyGranted={alreadyGranted}
          onGrant={onGrant}
        />
      ) : (
        <div
          className={cn(
            'max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed shadow-xs',
            mine
              ? 'rounded-br-md bg-selected text-selected-foreground'
              : 'rounded-bl-md bg-muted text-foreground dark:bg-muted/70'
          )}
        >
          {hasAttachmentContent ? (
            <>
              {message.location ? (
                <ChatLocationCard
                  conversationId={message.conversationId}
                  messageId={message.id}
                  location={message.location}
                  mine={mine}
                />
              ) : null}
              {hasAttachments ? (
                <div className={cn('space-y-1', message.location && 'mt-2')}>
                  {collage ? (
                    <div className="grid grid-cols-2 gap-1.5" data-chat-album>
                      {albumImages.map((attachment, albumIndex) => {
                        const downloadLabel = CHAT_THREAD_COPY.downloadFile.replace(
                          '{name}',
                          attachment.fileName
                        );
                        return (
                          <div key={attachment.id} className="relative aspect-square rounded-lg">
                            <ChatAttachmentPreview
                              conversationId={message.conversationId}
                              attachment={attachment}
                              messageId={message.id}
                              threadTitle={threadTitle}
                              mine={mine}
                              label={downloadLabel}
                              onDownload={onDownload}
                              onOpen={onOpen}
                              resolveUrl={resolveAttachmentUrl}
                              transcript={null}
                              compact
                              onForward={
                                onForwardMessage ? () => onForwardMessage(message) : undefined
                              }
                              onJump={
                                onJumpToMessage ? () => onJumpToMessage(message.id) : undefined
                              }
                              transferState={transferState}
                              onRetryTransfer={onRetry}
                            />
                            {albumIndex === 3 && imageAttachments.length > 4 ? (
                              <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-lg bg-black/50 text-sm font-bold text-white">
                                +{imageAttachments.length - 4}
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  <ul className="space-y-1">
                    {(collage ? otherAttachments : message.attachments).map((attachment) => {
                      const downloadLabel = CHAT_THREAD_COPY.downloadFile.replace(
                        '{name}',
                        attachment.fileName
                      );

                      return (
                        <li key={attachment.id}>
                          {/* The viewer's exact kind decides the preview: pictures
                              and voice notes keep their players, while video, other
                              audio and documents gain a card before the full view
                              (#2233, ADR-0246). */}
                          <ChatAttachmentPreview
                            conversationId={message.conversationId}
                            attachment={attachment}
                            messageId={message.id}
                            threadTitle={threadTitle}
                            mine={mine}
                            label={downloadLabel}
                            onDownload={onDownload}
                            onOpen={onOpen}
                            resolveUrl={resolveAttachmentUrl}
                            transcript={
                              chatAttachmentIsVoiceNote(attachment.mimeType) ? message.body : null
                            }
                            onForward={
                              onForwardMessage ? () => onForwardMessage(message) : undefined
                            }
                            onJump={onJumpToMessage ? () => onJumpToMessage(message.id) : undefined}
                            transferState={transferState}
                            onRetryTransfer={onRetry}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
              {message.body ? (
                <p dir="auto" className="mt-2 whitespace-pre-wrap wrap-anywhere bidi-lines">
                  <ChatBody
                    text={message.body}
                    sources={message.sources}
                    sourceAnchor={`source-${message.id}`}
                    dismissOnNavigate={dismissOnNavigate}
                  />
                </p>
              ) : !message.location && !agentOutput && attachmentOnlyLabel ? (
                <p className="mt-2 text-xs italic opacity-70">{attachmentOnlyLabel}</p>
              ) : null}
              {agentContent ? (
                <>
                  <AssistantVisual
                    visual={message.visual}
                    messageId={message.id}
                    hasVisual={message.hasVisual}
                    size={message.visualSize}
                  />
                  {!forwarded && message.senderKind === 'agent' ? (
                    <WebSources
                      sources={message.sources}
                      anchorPrefix={`source-${message.id}`}
                      readNote={!/\[\d{1,2}\]/.test(message.body ?? '')}
                    />
                  ) : null}
                </>
              ) : null}
            </>
          ) : (
            <>
              {message.body ? (
                <p dir="auto" className="whitespace-pre-wrap wrap-anywhere bidi-lines">
                  <ChatBody
                    text={message.body}
                    sources={message.sources}
                    sourceAnchor={`source-${message.id}`}
                    dismissOnNavigate={dismissOnNavigate}
                  />
                </p>
              ) : attachmentOnlyLabel && !agentOutput ? (
                <p className="text-xs italic opacity-70">{attachmentOnlyLabel}</p>
              ) : null}
              {agentContent ? (
                <>
                  <AssistantVisual
                    visual={message.visual}
                    messageId={message.id}
                    hasVisual={message.hasVisual}
                    size={message.visualSize}
                  />
                  {!forwarded && message.senderKind === 'agent' ? (
                    <WebSources
                      sources={message.sources}
                      anchorPrefix={`source-${message.id}`}
                      readNote={!/\[\d{1,2}\]/.test(message.body ?? '')}
                    />
                  ) : null}
                </>
              ) : null}
            </>
          )}
          {/* A confirmed card keeps its own body, so the file it produced rides
              outside the bubble: the card says what ran, the picture says what it
              made, and both survive a reload (ADR-0216). */}
          {!deleted && agentContent ? (
            <AssistantMedia
              media={generated}
              conversationId={message.conversationId}
              messageId={message.id}
              threadTitle={threadTitle}
              mine={mine}
              onOpen={onOpenMedia ? (media) => onOpenMedia(media) : undefined}
              resolveMedia={resolveMediaUrl}
              onDownloadMedia={onDownloadMedia}
              onForward={onForwardMessage ? () => onForwardMessage(message) : undefined}
              onJump={onJumpToMessage ? () => onJumpToMessage(message.id) : undefined}
              transferState={transferState}
              onRetryTransfer={onRetry}
            />
          ) : null}
        </div>
      )}

      <div
        data-visual="chat-message-time"
        className="flex items-center gap-2 text-fluid-xs text-metadata"
      >
        {selectionMode && selectable && (
          <button
            type="button"
            role="checkbox"
            data-selection-control
            aria-checked={selected}
            aria-label={CHAT_FORWARD_COPY.forwardSelectMessage}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelect?.(message.id);
            }}
            className={cn(
              'grid size-4 shrink-0 place-items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              selected
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border/70 bg-background'
            )}
          >
            {selected && <Check size={11} aria-hidden="true" />}
          </button>
        )}
        <span>{chatTimeAgo(message.createdAt)}</span>
        {state?.status === 'failed' && (
          <span className="inline-flex min-w-0 items-center gap-1 text-destructive/80">
            <CircleAlert size={12} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{state.error ?? CHAT_THREAD_COPY.sendFailed}</span>
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 font-bold underline-offset-2 hover:underline"
            >
              {CHAT_THREAD_COPY.retry}
            </button>
          </span>
        )}
        {message.editedAt && !deleted && <span>· {CHAT_THREAD_COPY.edited}</span>}
        {receipt && <span>· {CHAT_THREAD_COPY.readReceipt}</span>}
        {/* An answer is text the member already has; the community door turns it
            into a draft with one confirmation (#1952). Only نور's settled lines
            carry it — a member's own message is not an artifact. */}
        {!selectionMode &&
          !mine &&
          !deleted &&
          settled &&
          !action &&
          !forwarded &&
          message.senderKind === 'agent' &&
          (message.body?.trim().length ?? 0) > 0 && (
            <PublishArtifactAction kind="answer" artifactId={message.id} variant="quiet" />
          )}
        {!selectionMode && copyable && (
          <button
            type="button"
            onClick={() => void copyBody()}
            aria-label={copied ? CHAT_THREAD_COPY.copied : CHAT_THREAD_COPY.copyLabel}
            className={cn(
              'rounded p-0.5 transition-safe hover:text-foreground',
              copied && 'text-success'
            )}
          >
            {copied ? (
              <Check size={12} aria-hidden="true" />
            ) : (
              <Copy size={12} aria-hidden="true" />
            )}
          </button>
        )}
        {!selectionMode && editable && (
          <button
            type="button"
            onClick={() => onEditStart(message)}
            aria-label={CHAT_THREAD_COPY.editLabel}
            className="rounded p-0.5 transition-safe hover:text-foreground"
          >
            <Pencil size={12} />
          </button>
        )}
        {!selectionMode && selectable && onForwardMessage && (
          <button
            type="button"
            onClick={() => onForwardMessage(message)}
            aria-label={CHAT_FORWARD_COPY.forwardTitle}
            title={CHAT_FORWARD_COPY.forwardTitle}
            className="rounded p-0.5 transition-safe hover:text-foreground"
          >
            <Forward size={12} aria-hidden="true" />
          </button>
        )}
        {!selectionMode && deletable && (
          <button
            type="button"
            onClick={() => onDelete(message.id)}
            aria-label={CHAT_THREAD_COPY.deleteLabel}
            className="rounded p-0.5 transition-safe hover:text-destructive"
          >
            <Trash size={12} />
          </button>
        )}
      </div>
    </div>
  );
});

function ForwardedHeader({
  forwarded,
  dismissOnNavigate,
}: {
  forwarded: NonNullable<ChatMessage['forwarded']>;
  dismissOnNavigate?: () => void;
}) {
  const sender = forwarded.sender;
  const memberName = sender?.name ?? sender?.username ?? CHAT_FORWARD_COPY.forwardedUnknownSender;
  const agentLabel = forwarded.specialistKey
    ? (forwarded.specialistRole ?? forwarded.specialistKey)
    : CHAT_FORWARD_COPY.forwardGeneralAgent;
  const name = forwarded.senderKind === 'agent' ? agentLabel : memberName;
  const href =
    forwarded.senderKind === 'agent'
      ? forwarded.specialistKey
        ? `/assistant?specialist=${encodeURIComponent(forwarded.specialistKey)}`
        : '/assistant'
      : sender?.username
        ? `/u/${encodeURIComponent(sender.username)}`
        : null;
  const profileLabel = CHAT_FORWARD_COPY.forwardedOpenProfile.replace('{name}', name);
  const linkClass =
    'font-bold text-foreground/80 underline-offset-2 hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
  return (
    <p className="flex max-w-[85%] flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-bold text-primary">
        <Forward size={11} aria-hidden="true" />
        {CHAT_FORWARD_COPY.forwardedTag}
      </span>
      <span>{CHAT_FORWARD_COPY.forwardedFrom}</span>
      {href ? (
        dismissOnNavigate ? (
          <DismissThenNavigateLink
            href={href}
            dismiss={dismissOnNavigate}
            aria-label={profileLabel}
            className={linkClass}
          >
            {name}
          </DismissThenNavigateLink>
        ) : (
          <Link href={href} aria-label={profileLabel} className={linkClass}>
            {name}
          </Link>
        )
      ) : (
        <span className="font-bold text-foreground/80">{name}</span>
      )}
    </p>
  );
}

export function ChatDaySeparator({ at }: { at: string }) {
  return (
    <p className="mx-auto my-1 rounded-full bg-muted/60 px-3 py-1 text-[11px] font-medium text-muted-foreground/80">
      {formatDaySeparator(at)}
    </p>
  );
}
