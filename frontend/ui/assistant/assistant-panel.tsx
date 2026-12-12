'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { CircleAlert } from 'lucide-react';

import { getChatAssistant, startAssistantChat } from '@/frontend/api/chats';
import {
  forgetAssistantThread,
  readAssistantSnapshot,
  writeAssistantSnapshot,
  type AssistantSnapshot,
} from '@/frontend/api/chats/assistant-cache';
import { rememberAssistantOpened } from './assistant-hint';
import { setAssistantPanelOpen } from '@/frontend/state/assistant-panel-presence';
import { focusChatMessage } from '@/frontend/state/chats/chat-audio-focus';
import type { ChatAudioTrack } from '@/frontend/state/chats/chat-audio-context';
import { useChatAssistant } from '@/frontend/state/chats/use-chat-assistant';
import { useChatThread } from '@/frontend/state/chats/use-chat-thread';
import { useComposerDraft } from '@/frontend/state/use-composer-draft';
import { assistantDraftKey, chatDraftKey } from '@/frontend/api/drafts/local-store';
import { CHAT_DRAFT_REMOTE } from '@/frontend/api/chats/drafts';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { useSession } from '@/frontend/state/session-provider';
import { cn } from '@/frontend/shared/cn';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import { whenGuardDropped } from '@/frontend/ui/primitives/overlay-back';
import { LoadingThread } from '@/frontend/ui/shared/loading-skeletons';
import { PlusIcon } from '@/frontend/ui/shared/plus-icon';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { useDismissThenNavigate } from '@/frontend/ui/shared/dismiss-then-navigate';
import { AssistantComposer } from '@/frontend/ui/chats/chat-assistant-composer';
import { ChatAudioInline } from '@/frontend/ui/chat-audio/chat-audio-bar';
import type { ChatComposerMode } from '@/frontend/ui/chats/chat-composer';
import { ChatMessageList } from '@/frontend/ui/chats/chat-message-list';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import { chatMediaFileName } from '@/shared/contracts/chat-media-file-name';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import { CHAT_THREAD_COPY } from '@/frontend/ui/chats/chat-thread-copy';
import { LastSeenLine } from '@/frontend/ui/chats/last-seen';
import { assistantOnlineLabels } from '@/frontend/ui/chats/last-seen-labels';
import {
  type AssistantOpening,
  type ChatAssistantState,
  type ChatAttachment,
  type ChatMessage,
  type ChatPeer,
} from '@/shared/contracts/chat';
import { FIRST_SCREEN_QUOTA } from '@/frontend/ui/chats/first-screen-quota';
import { AssistantFirstScreen } from './assistant-first-screen';
import { AssistantOrb } from './assistant-orb';
import { ASSISTANT_HOME_COPY } from './assistant-home-copy';
import { assistantNameIn, assistantNameOr } from './assistant-name';
import { ASSISTANT_PANEL_COPY } from './assistant-panel-copy';
import { ScreenContextPublisher } from '@/frontend/ui/ScreenContextPublisher';
import './assistant.css';

/** The faces the panel can wear before a single word is sent. */
type PanelState = 'loading' | 'guest' | 'unavailable' | 'failed' | 'pre' | 'ready';

/** The viewer's PDF and highlight code is loaded only when a file is opened. */
const FileViewer = dynamic(
  () => import('@/frontend/ui/viewer/file-viewer').then((module) => module.FileViewer),
  { ssr: false }
);

/** The member picker is only needed by a forward, never by a page's first frame. */
const NewConversationPanel = dynamic(
  () =>
    import('@/frontend/ui/chats/new-conversation-panel').then(
      (module) => module.NewConversationPanel
    ),
  { ssr: false }
);

/**
 * نور in the corner, opened over whatever the member was reading (ADR-0143).
 *
 * The panel is the assistant's *short conversation*, not a second version of it:
 * the same thread the site's `/chats/<id>` screen draws, read through the same
 * state, written through the same composer, and drawn by the same message list
 * (#1562). It does not create that thread on open: the first screen holds the
 * composer and the questions the tool registry advertises, and the thread is
 * minted by the first message (#1859). An open that goes nowhere leaves no row.
 *
 * Two things the panel owns and the thread does not: the conversation is opened
 * lazily, and it is *only connected while it is on screen* — `useChatThread`'s
 * `active` flag. A closed panel keeps the rows it last painted in memory and
 * holds no Local Store connection and no subscription, which is what lets the
 * launcher keep it mounted (ADR-0150) without paying for a conversation nobody
 * is reading.
 *
 * The states are the server's answers, not guesses: no provider key
 * (`available`), or a day whose allowance is spent (the composer says so
 * itself). Every plan has an allowance, so there is no paid-only face here
 * (#1456). A guest sees the invitation, not a composer that would refuse every
 * question.
 */
export function AssistantPanel({
  open,
  onDismiss,
  launcherRef,
}: {
  /** Kept mounted across closes so a reopen paints what the last look held. */
  open: boolean;
  onDismiss: () => void;
  /** The launcher that opened this sheet; focus returns here when it closes. */
  launcherRef?: RefObject<HTMLButtonElement | null>;
}) {
  const {
    user,
    isLoading: sessionLoading,
    assistantName: sessionAssistantName,
    assistantVoice,
  } = useSession();
  const { identity } = useLocalIdentity();
  const navigate = useDismissThenNavigate(onDismiss);
  const router = useRouter();
  const userId = user?.id ?? null;
  const [threadId, setThreadId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  /** The pencil loads a settled answer into this composer, not a field in the bubble (ADR-0248). */
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const stashedDraft = useRef<string | null>(null);
  /**
   * The panel's unsent words: the open thread's draft once there is one, and the
   * first message's before this panel has minted a thread. A reload restores it.
   */
  const composerDraft = useComposerDraft(
    threadId ? chatDraftKey(threadId) : assistantDraftKey(null),
    { enabled: editing === null, remote: CHAT_DRAFT_REMOTE }
  );
  const draft = composerDraft.value;
  const setDraft = composerDraft.setValue;
  const [remembered, setRemembered] = useState<AssistantSnapshot | null>(null);
  /** The first screen's member line and questions, read once per open. */
  const [opening, setOpening] = useState<AssistantOpening | null>(null);
  /** The state read while there is no thread to own a hook's meter. */
  const [preState, setPreState] = useState<ChatAssistantState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [forwardItem, setForwardItem] = useState<FileViewerItem | null>(null);
  const [forwarding, setForwarding] = useState(false);
  /** The thread the bootstrap has settled on, readable without re-running it. */
  const threadIdRef = useRef<string | null>(null);
  /** One `shown` event per open, even when an effect re-runs. */
  const shownRef = useRef<string | null>(null);
  /** Concurrent first sends share one thread rather than racing two POSTs. */
  const startingRef = useRef<Promise<string | null> | null>(null);

  const rememberThread = useCallback((id: string | null) => {
    threadIdRef.current = id;
    setThreadId(id);
  }, []);

  const {
    thread,
    messages,
    actions,
    isLoading,
    readFailed,
    hasOlder,
    pending,
    loadOlder,
    retrySend,
    attachmentUrl,
    edit,
    remove,
    resolveAction,
    grantableTools,
    grantedTools,
    grantTool,
    /** Asked for only when a file is staged (#2325): an open pays nothing. */
    quota,
    loadQuota,
    refresh,
  } = useChatThread(threadId ?? '', { active: open && Boolean(threadId) });

  // The first message creates the thread mid-turn; the callback the hook holds
  // must reach the refresh bound to the *new* id, not the empty one it started
  // with, or the finished turn would look like a failed read (#1859).
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const assistant = useChatAssistant(threadId ?? '', Boolean(userId && threadId), () => {
    void refreshRef.current();
  });

  /** The panel's thread is the same one the route draws, so its files get the same gallery. */
  const viewerItems = useMemo<FileViewerItem[]>(
    () =>
      messages.flatMap((message) => [
        ...message.attachments.map((attachment) => ({
          id: attachment.id,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          byteSize: attachment.byteSize,
          conversationId: message.conversationId,
          resolveUrl: () => attachmentUrl(attachment),
        })),
        ...(message.media
          ? [
              {
                id: `media:${message.media.url}`,
                fileName: chatMediaFileName(message.media),
                mimeType: message.media.mimeType,
                byteSize: 0,
                resolveUrl: async () => message.media!.url,
              },
            ]
          : []),
      ]),
    [messages, attachmentUrl]
  );

  // The shell's floating player steps aside for this sheet: the sheet draws its
  // own copy above the composer, inside the card.
  useEffect(() => {
    setAssistantPanelOpen(open);
    return () => setAssistantPanelOpen(false);
  }, [open]);

  /**
   * A clip from this conversation scrolls to its line in the sheet. A clip from
   * another conversation dismisses the sheet and opens that thread, because the
   * member asked to return to it.
   */
  function jumpToClip(track: ChatAudioTrack): void {
    if (!track.conversationId || !track.messageId) return;
    if (thread?.id === track.conversationId) {
      focusChatMessage(track.messageId);
      return;
    }
    onDismiss();
    void whenGuardDropped().then(() =>
      router.push(`/chats/${track.conversationId}?message=${encodeURIComponent(track.messageId)}`)
    );
  }

  function openMedia(media: ChatMedia) {
    const index = viewerItems.findIndex((item) => item.id === `media:${media.url}`);
    if (index >= 0) setViewerIndex(index);
  }

  async function forwardTo(peer: ChatPeer) {
    const item = forwardItem;
    if (!item) return;
    setForwarding(true);
    try {
      const { forwardChatAttachment } =
        await import('@/frontend/state/chats/forward-chat-attachment');
      const result = await forwardChatAttachment(item, peer.id);
      setNotice(
        result.ok ? FILE_VIEWER_INLINE_COPY.forwarded : FILE_VIEWER_INLINE_COPY.forwardFailed
      );
      if (result.ok) {
        setForwardItem(null);
        setViewerIndex(null);
      }
    } catch {
      setNotice(FILE_VIEWER_INLINE_COPY.forwardFailed);
    } finally {
      setForwarding(false);
    }
  }

  // A different member is a different conversation. The panel is mounted at the
  // root and outlives a sign-out, so nothing of the previous identity may stay
  // in the component — not the thread, its messages, the draft or the face. The
  // draft hook resets itself on the identity change; clearing it here would
  // write an empty draft into the new namespace.
  useEffect(() => {
    rememberThread(null);
    setFailure(null);
    setNotice(null);
    setRemembered(null);
    setOpening(null);
  }, [identity, rememberThread]);

  // A first screen is read once per open: the questions come from the tool
  // registry and the lead from the member's own products. No conversation is
  // minted here — the first message does that (#1859). A remembered thread is
  // still handed to the hook, so a return visit opens the conversation they had.
  useEffect(() => {
    if (!open || sessionLoading || !userId) return;
    const key = `${userId}:${identity}:${retryKey}`;
    if (shownRef.current === key) return;
    shownRef.current = key;

    const snapshot = readAssistantSnapshot(identity);
    if (snapshot) setRemembered(snapshot);
    if (!threadIdRef.current) {
      const rememberedId = snapshot?.threadId ?? null;
      if (rememberedId) rememberThread(rememberedId);
    }

    setFailure(null);
    // The panel is mounted for the life of the app, not of this effect. A
    // re-render can clean the effect up mid-read; cancelling the answer then
    // would leave the first screen loading forever while the dedupe key below
    // refuses to ask again. Keep the answer instead.
    void getChatAssistant({ opening: true })
      .then((state) => {
        setPreState({ available: state.available, allowance: state.allowance });
        setOpening(state.opening ?? null);
      })
      .catch(() => {
        setFailure(ASSISTANT_PANEL_COPY.failed);
        setOpening(null);
      });
  }, [open, userId, identity, sessionLoading, retryKey, rememberThread]);

  // Closing the sheet starts a new first screen: the next open records its own
  // `shown` event instead of inheriting the one this open spent.
  useEffect(() => {
    if (!open) shownRef.current = null;
  }, [open]);

  // A remembered thread the device cannot paint and the server will not answer
  // is not a thread any more: forget it, and let the retry create the one the
  // server owns. A failed read with a page already on screen is an offline open
  // and keeps what it has.
  useEffect(() => {
    if (!open || !userId || !threadId) return;
    if (isLoading || thread || !readFailed) return;

    forgetAssistantThread(identity);
    rememberThread(null);
    setFailure(ASSISTANT_PANEL_COPY.failed);
  }, [open, userId, threadId, isLoading, thread, readFailed, identity, rememberThread]);

  // The live answer replaces the remembered one the moment it lands.
  useEffect(() => {
    if (!userId || !threadId || assistant.allowance === null) return;
    writeAssistantSnapshot(identity, {
      threadId,
      available: assistant.available,
      allowance: assistant.allowance,
    });
  }, [identity, userId, threadId, assistant.available, assistant.allowance]);

  // Before the live read answers, the last remembered face is the honest one:
  // whether the deployment has a provider key is the answer the panel draws
  // first, and the live read replaces it a moment later.
  const measured = assistant.allowance !== null;
  const available = measured ? assistant.available : (remembered?.available ?? true);

  // While there is no thread, the read that projected the first screen is the
  // meter: the hook has no conversation to measure yet.
  const openingMeasured = preState !== null;
  const openingAvailable = openingMeasured ? (preState?.available ?? true) : false;

  const state: PanelState = sessionLoading
    ? 'loading'
    : !userId
      ? 'guest'
      : failure || readFailed
        ? 'failed'
        : thread
          ? available
            ? 'ready'
            : 'unavailable'
          : openingMeasured
            ? openingAvailable
              ? 'pre'
              : 'unavailable'
            : 'loading';

  /** The thread is minted by the first message, never by opening the sheet. */
  async function ensureThread(): Promise<string | null> {
    if (threadIdRef.current) return threadIdRef.current;
    if (!startingRef.current) {
      startingRef.current = startAssistantChat()
        .then((result) => {
          if (!result.conversationId) {
            setFailure(result.error ?? ASSISTANT_PANEL_COPY.failed);
            return null;
          }
          rememberThread(result.conversationId);
          rememberAssistantOpened();
          return result.conversationId;
        })
        .catch(() => {
          setFailure(ASSISTANT_PANEL_COPY.failed);
          return null;
        })
        .finally(() => {
          startingRef.current = null;
        });
    }
    return startingRef.current;
  }

  async function ask(body: string, files: File[]) {
    // The field empties on the press, not on the answer (#1541).
    void composerDraft.clear();
    const id = await ensureThread();
    if (!id) return;
    await assistant.ask(body, files, { conversationId: id });
  }

  function startEdit(message: ChatMessage) {
    if (editing) return;
    stashedDraft.current = draft;
    // Store the sentence the pencil displaces before the draft hook pauses.
    void composerDraft.flush();
    setEditing({ id: message.id, body: message.body ?? '' });
    setDraft(message.body ?? '');
  }

  function cancelEdit() {
    setEditing(null);
    if (stashedDraft.current !== null) setDraft(stashedDraft.current);
    stashedDraft.current = null;
  }

  async function saveEdit() {
    if (!editing || savingEdit) return;
    const body = draft.trim();
    if (!body) return;
    // The save ends the edit the way Cancel does, minus the discard: the row
    // takes the new body and the field goes back to the unsent words the pencil
    // displaced (ADR-0248, decision 3). Leaving the edited body in the field
    // turned one saved line into a draft waiting to be sent again.
    const restore = stashedDraft.current ?? '';
    setSavingEdit(true);
    try {
      if (await edit(editing.id, body)) {
        setEditing(null);
        setDraft(restore);
        stashedDraft.current = null;
      }
    } finally {
      setSavingEdit(false);
    }
  }

  const composerMode: ChatComposerMode = editing
    ? {
        kind: 'edit',
        saveLabel: ASSISTANT_PANEL_COPY.save,
        cancelLabel: ASSISTANT_PANEL_COPY.cancel,
        saving: savingEdit,
        onSave: () => void saveEdit(),
        onCancel: cancelEdit,
      }
    : { kind: 'compose' };

  const download = useCallback(
    async (attachment: ChatAttachment) => {
      const signed = await attachmentUrl(attachment);
      if (signed) window.location.assign(signed);
    },
    [attachmentUrl]
  );

  // A delete is the one write the panel keeps a dialog for: the row's own menu
  // is one tap, and a tombstone is not undoable.
  async function confirmRemove() {
    if (!confirmDelete) return;
    setRemoving(true);
    try {
      setNotice(await remove(confirmDelete));
      setConfirmDelete(null);
    } finally {
      setRemoving(false);
    }
  }

  function retry() {
    setFailure(null);
    setNotice(null);
    if (threadId) {
      void refresh();
      return;
    }
    setRetryKey((key) => key + 1);
  }

  /**
   * A state that is not a conversation does not need a conversation's height:
   * the invitation and the failure are short answers, and a 640px card around
   * four lines reads as an empty page. The size returns the moment the thread is
   * ready, which is the one jump the panel is allowed.
   */
  const compact = state === 'guest' || state === 'unavailable' || state === 'failed';

  /**
   * The one line under the name (ADR-0173): the turn's own phase while it runs,
   * and "waiting for you" once a proposal is open — including after the stream
   * ends, because a write the member must confirm is not activity, it is a block.
   */
  const openAction = actions.some((action) => action.status === 'proposed');
  const phaseLine = assistant.isStreaming
    ? assistant.phase?.kind === 'tool'
      ? assistant.phase.label
      : assistant.phase?.kind === 'waiting'
        ? ASSISTANT_PANEL_COPY.waiting
        : assistant.phase?.kind === 'writing'
          ? ASSISTANT_PANEL_COPY.writing
          : assistant.phase?.kind === 'proposal'
            ? ASSISTANT_PANEL_COPY.needsYou
            : ASSISTANT_PANEL_COPY.thinking
    : openAction
      ? ASSISTANT_PANEL_COPY.needsYou
      : null;

  /**
   * The name the member gave their copy, painted from the snapshot before the
   * server answers (ADR-0224, ADR-0150), then from the session's one read
   * (ADR-0229). The fallback is the deployment's default name, which is what a
   * member who never saved one sees anyway.
   */
  const assistantName = assistantNameOr(
    remembered?.name ?? sessionAssistantName ?? ASSISTANT_PANEL_COPY.title
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDismiss()}>
      {/* Where the member is, published for the turn (ADR-0181). It lives in the
          panel's own chunk rather than the site's shell: the eyes are only ever
          spent on a question, so a page that never asks pays nothing for them.
          The boundary is what keeps `useSearchParams` out of any static render. */}
      <Suspense fallback={null}>
        <ScreenContextPublisher />
      </Suspense>
      <DialogContent
        returnFocusTo={launcherRef}
        data-assistant-panel
        hideClose
        className={cn(
          'flex flex-col gap-0 overflow-hidden p-0 font-sans',
          'max-sm:flex max-sm:flex-col max-sm:bottom-0 max-sm:max-w-none max-sm:w-full max-sm:rounded-none max-sm:rounded-t-3xl',
          'sm:inset-x-auto sm:inset-y-auto sm:mx-0 sm:my-0 sm:bottom-6 sm:start-6 sm:w-[26rem]',
          compact
            ? 'max-sm:h-auto max-sm:max-h-[80dvh] sm:h-auto'
            : 'max-sm:h-[calc(92dvh-var(--roy-keyboard-cover,0px))] sm:h-[min(38rem,calc(100dvh-3rem))]'
        )}
      >
        <header className="relative shrink-0 border-b border-border/40 bg-card/40 px-4 py-3">
          {/* The mark and the name are the door to the assistant's page
              (ADR-0224): one tap, no second product's word in the conversation.
              The push waits for the history entry the open dialog owns to be
              dropped, because closing it and navigating in the same gesture used
              to lose the push and leave the page put (ADR-0095, ADR-0150). */}
          <DialogTitle aria-label={assistantName} className="text-xl leading-none text-foreground">
            <Link
              href="/assistant"
              aria-label={assistantNameIn(ASSISTANT_HOME_COPY.openPage, assistantName)}
              onClick={(event) => navigate(event, '/assistant')}
              className="flex max-w-full items-center gap-3 rounded-xl text-start transition-safe hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <AssistantOrb className="size-10" online />
              {/* The name and its line are one column, so the line starts where
                  the name does instead of under the orb (ADR-0224). */}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{assistantName}</span>
                {/* The slot is always reserved, so the header does not jump when
                    a turn starts; it is also the only live region in the panel. */}
                <span
                  aria-live="polite"
                  className="mt-0.5 block min-h-4 truncate text-xs font-medium text-primary"
                >
                  {/* The slot is never empty: while no turn is running, the
                      assistant is simply available (ADR 0212). A turn still owns
                      the line. */}
                  {phaseLine ?? (
                    <LastSeenLine labels={assistantOnlineLabels(assistantVoice)} alwaysOnline />
                  )}
                </span>
              </span>
            </Link>
          </DialogTitle>
          <Link
            href="/chats/new"
            onClick={(event) => navigate(event, '/chats/new')}
            aria-label={ASSISTANT_HOME_COPY.newThread}
            data-visual="assistant-new-chat"
            className="absolute inset-e-4 top-3 inline-flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PlusIcon className="size-5" />
          </Link>
        </header>

        {state === 'ready' && thread ? (
          <ChatMessageList
            thread={thread}
            messages={messages}
            isMine={(message) => message.senderKind === 'user'}
            actions={actions}
            assistant={assistant}
            pending={pending}
            hasOlder={hasOlder}
            onLoadOlder={loadOlder}
            onRetry={retrySend}
            onResolve={resolveAction}
            grantableTools={grantableTools}
            grantedTools={grantedTools}
            onGrant={grantTool}
            onEditStart={startEdit}
            onDelete={(id) => setConfirmDelete(id)}
            onDownload={(attachment) => void download(attachment)}
            onOpen={(attachment) => {
              const index = viewerItems.findIndex((item) => item.id === attachment.id);
              if (index >= 0) setViewerIndex(index);
            }}
            onOpenMedia={openMedia}
            resolveAttachmentUrl={attachmentUrl}
            /* The list is live by default: the panel and the thread share one
               announcement contract, so neither passes it. */
            attachmentOnlyLabel={ASSISTANT_PANEL_COPY.attachmentOnly}
            dismissOnNavigate={onDismiss}
            intro={
              messages.length === 0 ? (
                // The same first screen the full-page thread opens on: the mark
                // and the member's own line. A member with no line has no
                // sentence, not a generic introduction — the two surfaces
                // resolve that the same way.
                <AssistantFirstScreen lead={opening?.lead ?? undefined} title={thread.title} />
              ) : null
            }
          />
        ) : state === 'pre' ? (
          <div className="min-h-0 flex-1 overscroll-contain overflow-y-auto dialog-scrollbar px-4 py-4">
            <AssistantFirstScreen lead={opening?.lead ?? undefined} />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overscroll-contain overflow-y-auto dialog-scrollbar px-4 py-4">
            {state === 'loading' ? (
              <PanelLoading />
            ) : state === 'guest' ? (
              <PanelGuest onDismiss={onDismiss} />
            ) : state === 'unavailable' ? (
              <PanelUnavailable />
            ) : (
              <PanelFailed onRetry={retry} />
            )}
          </div>
        )}

        {(notice || (state === 'ready' && failure)) && (
          <p
            role="alert"
            className="shrink-0 border-t border-border/40 bg-muted/40 px-4 py-2 text-xs font-medium text-foreground/80"
          >
            {notice ?? failure}
          </p>
        )}

        <ChatAudioInline onJump={jumpToClip} />

        {state === 'ready' && thread ? (
          <AssistantComposer
            assistant={assistant}
            quota={quota}
            onNeedQuota={loadQuota}
            draft={draft}
            onDraft={setDraft}
            onAsk={(body, files) => void ask(body, files)}
            placeholder={ASSISTANT_PANEL_COPY.placeholder}
            sendLabel={ASSISTANT_PANEL_COPY.send}
            stopLabel={ASSISTANT_PANEL_COPY.stop}
            mode={composerMode}
          />
        ) : state === 'pre' ? (
          <AssistantComposer
            assistant={{
              available: preState?.available ?? true,
              allowance: preState?.allowance ?? null,
              error: null,
              isStreaming: assistant.isStreaming,
              stop: assistant.stop,
            }}
            quota={FIRST_SCREEN_QUOTA}
            draft={draft}
            onDraft={setDraft}
            onAsk={(body, files) => void ask(body, files)}
            placeholder={ASSISTANT_PANEL_COPY.placeholder}
            sendLabel={ASSISTANT_PANEL_COPY.send}
            stopLabel={ASSISTANT_PANEL_COPY.stop}
          />
        ) : null}
      </DialogContent>

      <ConfirmDialog
        open={confirmDelete !== null}
        title={CHAT_THREAD_COPY.deleteMessageTitle}
        message={CHAT_THREAD_COPY.deleteMessageMessage}
        confirmLabel={CHAT_THREAD_COPY.delete}
        cancelLabel={CHAT_THREAD_COPY.cancel}
        variant="danger"
        isConfirming={removing}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => void confirmRemove()}
      />

      {viewerIndex !== null && (
        <FileViewer
          open
          onOpenChange={(next) => {
            if (!next) setViewerIndex(null);
          }}
          items={viewerItems}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
          onDownload={(item) => void download(item)}
          onForward={(item) => setForwardItem(item)}
        />
      )}

      {forwardItem !== null && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) setForwardItem(null);
          }}
        >
          <DialogContent className="sm:max-w-md" aria-busy={forwarding}>
            <DialogTitle>{FILE_VIEWER_INLINE_COPY.forward}</DialogTitle>
            <DialogDescription className="sr-only">
              {FILE_VIEWER_INLINE_COPY.chooseChat}
            </DialogDescription>
            <NewConversationPanel
              onPick={(peer) => void forwardTo(peer)}
              onClose={() => setForwardItem(null)}
            />
          </DialogContent>
        </Dialog>
      )}
    </Dialog>
  );
}

function PanelGuest({ onDismiss }: { onDismiss: () => void }) {
  const { assistantName } = useSession();
  return (
    <div className="flex h-full flex-col items-center justify-center px-2 py-8 text-center">
      <AssistantOrb className="size-20" glyphClassName="size-[54%]" />
      <p className="mt-5 text-2xl font-bold text-foreground">
        {assistantNameIn(ASSISTANT_PANEL_COPY.guestTitle, assistantName)}
      </p>
      <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground">
        {assistantNameIn(ASSISTANT_PANEL_COPY.guestBody, assistantName)}
      </p>
      <SignInCta
        href="/auth/login"
        dismiss={onDismiss}
        className="mt-6 inline-flex items-center justify-center px-6 py-3 text-sm font-bold"
      >
        {ASSISTANT_PANEL_COPY.signIn}
      </SignInCta>
    </div>
  );
}

function PanelUnavailable() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-2 py-8 text-center">
      <AssistantOrb className="size-16 opacity-60" />
      <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted-foreground">
        {ASSISTANT_PANEL_COPY.unavailable}
      </p>
    </div>
  );
}

function PanelFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-2 py-8 text-center">
      <CircleAlert className="size-8 text-destructive" aria-hidden="true" />
      <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">
        {ASSISTANT_PANEL_COPY.failed}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-full border border-border/70 px-4 py-2 text-xs font-bold text-foreground transition-safe hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {ASSISTANT_PANEL_COPY.retry}
      </button>
    </div>
  );
}

function PanelLoading() {
  return <LoadingThread framed={false} label={ASSISTANT_PANEL_COPY.loading} className="py-2" />;
}
