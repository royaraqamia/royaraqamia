'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { CircleAlert } from 'lucide-react';

import { getChatAssistant, getChatStoredFileUrl, startAssistantChat } from '@/frontend/api/chats';
import {
  removeChatAttachmentObjects,
  uploadChatAttachment,
} from '@/frontend/transport/supabase/chat-attachments';
import { ApiError } from '@/frontend/transport/http';
import { saveDownload } from '@/frontend/shared/download';
import { isOnlineNow, useOnlineStatus } from '@/frontend/state/use-online-status';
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
import { Dialog, DialogContent, DialogTitle } from '@/frontend/ui/primitives/dialog';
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
import { PendingMessageRow } from '@/frontend/ui/chats/pending-message-row';
import { createPendingTurn, type PendingTurn } from '@/frontend/state/chats/pending-turn';
import { previewOutgoingMessage } from '@/frontend/api/chats/optimistic-preview';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import {
  hasNativeFileViewer,
  tryOpenInNativeViewer,
} from '@/frontend/shared/file-viewer/native-viewer-door';
import { fileViewerKind, type FileViewerItem } from '@/shared/contracts/file-viewer';
import {
  chatAttachmentPreviewUrl,
  chatMediaPreviewUrl,
} from '@/frontend/shared/file-viewer/preview-url';
import { chatMediaFileName } from '@/shared/contracts/chat-media-file-name';
import { chatMediaList, chatMediaLocation } from '@/shared/contracts/chat-media-constants';
import { chatAttachmentIsVoiceNote } from '@/shared/contracts/chat-constants';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import { CHAT_THREAD_COPY } from '@/frontend/ui/chats/chat-thread-copy';
import { LastSeenLine } from '@/frontend/ui/chats/last-seen';
import { assistantOnlineLabels } from '@/frontend/ui/chats/last-seen-labels';
import {
  type ChatAgentAllowance,
  type ChatAttachment,
  type ChatAttachmentInput,
  type ChatLocationInput,
  type ChatMessage,
} from '@/shared/contracts/chat';
import { FIRST_SCREEN_QUOTA } from '@/frontend/ui/chats/first-screen-quota';
import { AssistantOrb } from './assistant-orb';
import { ASSISTANT_HOME_COPY } from './assistant-home-copy';
import { assistantNameIn, assistantNameOr } from './assistant-name';
import { ASSISTANT_PANEL_COPY } from './assistant-panel-copy';
import { ScreenContextPublisher } from '@/frontend/ui/ScreenContextPublisher';
import './assistant.css';

/** The faces the panel can wear before a single word is sent. */
type PanelState = 'loading' | 'guest' | 'unavailable' | 'failed' | 'pre' | 'ready';

/** A fresh array for a draft with no files, so the render does not allocate one per tick. */
const NO_UPLOADED: ChatAttachmentInput[] = [];

/** The viewer's PDF and highlight code is loaded only when a file is opened. */
const FileViewer = dynamic(
  () => import('@/frontend/ui/viewer/file-viewer').then((module) => module.FileViewer),
  { ssr: false }
);

/** The forward picker is fetched on the first forward, never on the panel's first frame. */
const ChatForwardDialog = dynamic(
  () =>
    import('@/frontend/ui/chats/new-conversation-panel').then((module) => module.ChatForwardDialog),
  { ssr: false }
);
const ChatSelectionBar = dynamic(
  () =>
    import('@/frontend/ui/chats/new-conversation-panel').then((module) => module.ChatSelectionBar),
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
  const online = useOnlineStatus();
  const [offlineOpen, setOfflineOpen] = useState(false);
  const offline = !online || offlineOpen;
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
  /** The files the draft already holds on the server, restored on this device. */
  const uploaded = composerDraft.attachments ?? NO_UPLOADED;
  const uploadedRef = useRef<ChatAttachmentInput[]>(uploaded);
  uploadedRef.current = uploaded;
  /** The device's own pick, still staged as a `File` with its rich preview. */
  const localUploadsRef = useRef<Map<File, ChatAttachmentInput>>(new Map());
  /** Re-render when an upload joins the map; the map itself is a ref. */
  const [, setUploadTick] = useState(0);
  const mappedLocal = new Set(localUploadsRef.current.values());
  /** Only the other device's files have no local tile to draw them. */
  const restoredUploaded = uploaded.filter((attachment) => !mappedLocal.has(attachment));
  /**
   * The hidden thread this draft already minted, or the one the first pick or
   * message will. It is a ref, not the panel's thread: the panel keeps drawing
   * the first screen until a visible message exists (#2420, #2421).
   */
  const draftThreadRef = useRef<string | null>(null);
  /** The first turn painted before its thread exists, then handed to the hook. */
  const [draftPending, setDraftPending] = useState<PendingTurn | null>(null);
  const draftPreviewsRef = useRef<Record<string, string>>({});
  /** Pending first-message attachment id -> the draft-restored file it came from. */
  const draftUploadSourcesRef = useRef<Record<string, ChatAttachmentInput>>({});
  const draftResumeRef = useRef<{
    body: string;
    files: File[];
    fresh: File[];
    held: ChatAttachmentInput[];
    location?: ChatLocationInput;
  } | null>(null);
  /** This instance's send count, so an upload that lands after it is dropped. */
  const sentRef = useRef(0);
  /** A pick removed while its bytes were still uploading is not the draft's. */
  const removedFilesRef = useRef<Set<File>>(new Set());
  const [remembered, setRemembered] = useState<AssistantSnapshot | null>(null);
  /** The state read while there is no thread to own a hook's meter. */
  const [preState, setPreState] = useState<{
    available: boolean;
    allowance: ChatAgentAllowance | null;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [forwardMessages, setForwardMessages] = useState<ChatMessage[] | null>(null);
  /** The thread the bootstrap has settled on, readable without re-running it. */
  const threadIdRef = useRef<string | null>(null);
  /** The identity this render belongs to, so a late answer cannot cross accounts. */
  const identityRef = useRef(identity);
  identityRef.current = identity;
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
    mediaUrl,
    mediaDownloadUrl,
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

  const enterSelection = useCallback((id: string) => {
    setSelectedMessageIds((current) => (current.includes(id) ? current : [...current, id]));
  }, []);
  const toggleSelection = useCallback((id: string) => {
    setSelectedMessageIds((current) =>
      current.includes(id) ? current.filter((candidate) => candidate !== id) : [...current, id]
    );
  }, []);
  const forwardSingle = useCallback((message: ChatMessage) => {
    setSelectedMessageIds((current) =>
      current.includes(message.id) ? current : [...current, message.id]
    );
    setForwardMessages([message]);
  }, []);
  const clearSelection = useCallback(() => {
    setSelectedMessageIds([]);
    setForwardMessages(null);
  }, []);
  useEffect(() => {
    setSelectedMessageIds((current) => {
      if (current.length === 0) return current;
      const present = new Set(
        messages.filter((message) => !message.deletedAt).map((message) => message.id)
      );
      const next = current.filter((id) => present.has(id));
      return next.length === current.length ? current : next;
    });
  }, [messages]);

  /** The panel's thread is the same one the route draws, so its files get the same gallery. */
  const viewerItems = useMemo<FileViewerItem[]>(() => {
    const pending = assistant.pending;
    const pendingUrl = assistant.pendingUrl;
    const items = new Map<string, FileViewerItem>();
    const assistantSenderName = assistantNameOr(sessionAssistantName);
    for (const message of messages) {
      for (const attachment of message.attachments) {
        const transcript = chatAttachmentIsVoiceNote(attachment.mimeType, attachment.fileName)
          ? message.body
          : null;
        const senderName =
          message.senderKind === 'agent'
            ? assistantSenderName
            : message.senderId === userId
              ? FILE_VIEWER_INLINE_COPY.selfSender
              : thread?.title;
        items.set(attachment.id, {
          id: attachment.id,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          byteSize: attachment.byteSize,
          conversationId: message.conversationId,
          messageId: message.id,
          createdAt: message.createdAt,
          ...(senderName ? { senderName } : {}),
          ...(attachment.width ? { width: attachment.width } : {}),
          ...(attachment.height ? { height: attachment.height } : {}),
          ...(transcript ? { transcript } : {}),
          resolveUrl: () => attachmentUrl(attachment),
          ...(fileViewerKind(attachment.mimeType, attachment.fileName) === 'pdf'
            ? {
                resolvePreviewUrl: (page: number, rotation?: number) =>
                  chatAttachmentPreviewUrl(message.conversationId, attachment.id, page, rotation),
              }
            : {}),
          resolveDownloadUrl: () => attachmentUrl(attachment, { download: true }),
        });
      }
    }
    const mediaEntries = [
      ...messages.flatMap((message) =>
        chatMediaList(message.media).map((item) => ({ item, message }))
      ),
      ...(assistant.media ?? []).map((item) => ({ item, message: null })),
    ];
    for (const { item: media, message } of mediaEntries) {
      const id = `media:${media.url}`;
      if (items.has(id)) continue;
      const location = chatMediaLocation(media.url);
      items.set(id, {
        id,
        fileName: chatMediaFileName(media),
        mimeType: media.mimeType,
        byteSize: media.byteSize ?? 0,
        ...(location.conversationId ? { conversationId: location.conversationId } : {}),
        ...(location.path ? { mediaPath: location.path } : {}),
        ...(message
          ? {
              messageId: message.id,
              createdAt: message.createdAt,
              senderName:
                message.senderKind === 'agent'
                  ? assistantSenderName
                  : message.senderId === userId
                    ? FILE_VIEWER_INLINE_COPY.selfSender
                    : thread?.title,
            }
          : {}),
        ...(media.transcript ? { transcript: media.transcript } : {}),
        resolveUrl: () => mediaUrl(media),
        ...(fileViewerKind(media.mimeType, chatMediaFileName(media)) === 'pdf' &&
        location.conversationId &&
        location.path
          ? {
              resolvePreviewUrl: (page: number, rotation?: number) =>
                chatMediaPreviewUrl(
                  location.conversationId!,
                  location.path!,
                  media.mimeType,
                  page,
                  rotation
                ),
            }
          : {}),
        resolveDownloadUrl: () => mediaDownloadUrl(media),
      });
    }
    // A pending first line or a running turn paints its own attachments; they
    // open in the same viewer before the server row replaces the local one.
    const pendingMessages = [assistant.pending?.message, draftPending?.message].filter(
      (message): message is ChatMessage => Boolean(message)
    );
    for (const message of pendingMessages) {
      for (const attachment of message.attachments) {
        if (items.has(attachment.id)) continue;
        items.set(attachment.id, {
          id: attachment.id,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          byteSize: attachment.byteSize,
          conversationId: message.conversationId || thread?.id || '',
          messageId: message.id,
          createdAt: message.createdAt,
          ...(attachment.width ? { width: attachment.width } : {}),
          ...(attachment.height ? { height: attachment.height } : {}),
          resolveUrl: async () => {
            if (message.id === pending?.message.id) {
              return pendingUrl(attachment);
            }
            const preview = draftPreviewsRef.current[attachment.id];
            if (preview) return preview;
            const source = draftUploadSourcesRef.current[attachment.id];
            return source ? getChatStoredFileUrl(source.storagePath, source.fileName) : null;
          },
        });
      }
    }
    return [...items.values()];
  }, [
    messages,
    assistant.media,
    assistant.pending,
    assistant.pendingUrl,
    draftPending,
    attachmentUrl,
    mediaUrl,
    mediaDownloadUrl,
    sessionAssistantName,
    userId,
    thread?.title,
    thread?.id,
  ]);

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

  function openViewerAt(index: number) {
    if (index < 0) return;
    const item = viewerItems[index];
    if (!item || !hasNativeFileViewer()) {
      setViewerIndex(index);
      return;
    }
    void tryOpenInNativeViewer(item).then((opened) => {
      if (!opened) setViewerIndex(index);
    });
  }

  function openMedia(media: ChatMedia) {
    const index = viewerItems.findIndex((item) => item.id === `media:${media.url}`);
    openViewerAt(index);
  }

  // A different member is a different conversation. The panel is mounted at the
  // root and outlives a sign-out, so nothing of the previous identity may stay
  // in the component — not the thread, its messages, the draft or the face. The
  // draft hook resets itself on the identity change; clearing it here would
  // write an empty draft into the new namespace.
  useEffect(() => {
    rememberThread(null);
    draftThreadRef.current = null;
    localUploadsRef.current.clear();
    removedFilesRef.current.clear();
    setDraftPending(null);
    draftResumeRef.current = null;
    for (const url of Object.values(draftPreviewsRef.current)) URL.revokeObjectURL(url);
    draftPreviewsRef.current = {};
    draftUploadSourcesRef.current = {};
    setFailure(null);
    setNotice(null);
    setRemembered(null);
  }, [identity, rememberThread]);

  useEffect(
    () => () => {
      for (const url of Object.values(draftPreviewsRef.current)) URL.revokeObjectURL(url);
    },
    []
  );

  // The server holds the hidden thread this device's draft writes to: a first
  // file minted it here, or another device did and the draft row names it
  // (#2420, #2421). A words-only draft names none, so the first send still mints.
  useEffect(() => {
    if (composerDraft.conversationId && !draftThreadRef.current) {
      draftThreadRef.current = composerDraft.conversationId;
    }
  }, [composerDraft.conversationId]);

  // A first screen is read once per open: the questions come from the tool
  // registry and the lead from the member's own products. No conversation is
  // minted here — the first message does that (#1859). A remembered thread is
  // still handed to the hook, so a return visit opens the conversation they had.
  useEffect(() => {
    if (!open || sessionLoading || !userId) return;
    const key = `${userId}:${identity}:${retryKey}:${online ? 'online' : 'offline'}`;
    if (shownRef.current === key) return;
    shownRef.current = key;

    const snapshot = readAssistantSnapshot(identity);
    if (snapshot) setRemembered(snapshot);
    if (!threadIdRef.current) {
      const rememberedId = snapshot?.threadId ?? null;
      if (rememberedId) rememberThread(rememberedId);
    }

    setFailure(null);
    const requestIdentity = identity;
    // The panel is mounted for the life of the app, not of this effect. A
    // re-render can clean the effect up mid-read; cancelling the answer then
    // would leave the first screen loading forever while the dedupe key below
    // refuses to ask again. Keep the answer instead.
    void getChatAssistant({ opening: true })
      .then(async (state) => {
        if (identityRef.current !== requestIdentity) return;
        setPreState({ available: state.available, allowance: state.allowance });
        // A fresh device has no remembered id: the server still names the
        // member's existing general-assistant thread, so the panel recovers the
        // conversation instead of drawing the empty first screen over it.
        if (!threadIdRef.current && state.threadId) rememberThread(state.threadId);
        // Keep the offline face until the remembered thread has actually been
        // re-read, so reconnecting cannot flip a cached open to a failure for
        // the frame the refresh is in flight.
        if (offlineOpen && threadIdRef.current) await refreshRef.current();
        setOfflineOpen(false);
      })
      .catch((error: unknown) => {
        if (identityRef.current !== requestIdentity) return;
        // Offline is not a failed conversation: keep the cached page (or the
        // first screen when there is none) and let the composer say why it is
        // quiet, rather than painting the retry error over data the device has.
        if (!isOnlineNow() || (error instanceof ApiError && error.isNetworkError)) {
          setOfflineOpen(true);
          setPreState({
            available: snapshot?.available ?? true,
            allowance: snapshot?.allowance ?? null,
          });
          return;
        }
        setFailure(ASSISTANT_PANEL_COPY.failed);
      });
  }, [open, userId, identity, sessionLoading, retryKey, online, offlineOpen, rememberThread]);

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
    // An offline open cannot tell a missing thread from an unreachable server;
    // keep the remembered id so reconnecting can still find the conversation.
    if (offline) return;

    forgetAssistantThread(identity);
    rememberThread(null);
    setFailure(ASSISTANT_PANEL_COPY.failed);
  }, [open, userId, threadId, isLoading, thread, readFailed, offline, identity, rememberThread]);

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

  const loadingRemembered = Boolean(threadId) && isLoading && !thread && !readFailed;
  const state: PanelState = sessionLoading
    ? 'loading'
    : !userId
      ? 'guest'
      : thread
        ? available
          ? 'ready'
          : 'unavailable'
        : loadingRemembered
          ? 'loading'
          : failure || (readFailed && !offline)
            ? 'failed'
            : openingMeasured || offline
              ? openingAvailable
                ? 'pre'
                : 'unavailable'
              : 'loading';

  /**
   * The hidden thread this draft writes to. A thread already on screen or named
   * by the server's draft is reused; otherwise the first pick or message mints
   * one. Minting is not opening: the panel keeps the first screen, and the row
   * stays invisible to both list reads until its first message lands (#1859,
   * #2420).
   */
  async function ensureThread(): Promise<string | null> {
    if (threadIdRef.current) return threadIdRef.current;
    if (draftThreadRef.current) return draftThreadRef.current;
    // The server's draft names the thread before the adopt effect has run.
    if (composerDraft.conversationId) {
      draftThreadRef.current = composerDraft.conversationId;
      return composerDraft.conversationId;
    }
    if (!startingRef.current) {
      startingRef.current = startAssistantChat()
        .then((result) => {
          if (!result.conversationId) {
            setFailure(result.error ?? ASSISTANT_PANEL_COPY.failed);
            return null;
          }
          draftThreadRef.current = result.conversationId;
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

  /**
   * A pick uploads into the draft at once: the first one mints the hidden
   * thread, and the draft row names it so another device restores both (#2421).
   * A refusal keeps the tile on this device, where the send can still try.
   */
  async function stagePicked(picked: File[]) {
    if (picked.length === 0) return;
    const id = await ensureThread();
    if (!id) return;

    const generation = sentRef.current;
    const saved: ChatAttachmentInput[] = [];
    const savedFiles: File[] = [];
    let failure: string | null = null;

    for (const file of picked) {
      try {
        const attachment = await uploadChatAttachment(id, file);
        // The member removed the tile while its bytes were on the wire.
        if (removedFilesRef.current.delete(file)) {
          await removeChatAttachmentObjects([attachment.storagePath]);
          continue;
        }
        saved.push(attachment);
        savedFiles.push(file);
      } catch (error) {
        failure = error instanceof Error ? error.message : CHAT_THREAD_COPY.sendFailed;
      }
    }

    if (saved.length === 0) {
      if (failure) setNotice(failure);
      return;
    }

    // The member sent while these bytes were still on the wire: the draft is
    // gone, and a late save would bring it back with a file nobody chose.
    if (generation !== sentRef.current) {
      await removeChatAttachmentObjects(saved.map((attachment) => attachment.storagePath));
      return;
    }

    // A panel with a conversation saves under that thread's key; before the
    // first message the pick belongs to the assistant's own draft, which names
    // the hidden thread it was uploaded into (#2420).
    const scope = threadIdRef.current ? chatDraftKey(threadIdRef.current) : assistantDraftKey(null);

    // Map the local files before the optimistic draft row renders, so the
    // uploaded chips never draw beside their own local tiles while the save is
    // in flight. The tile keeps its local preview until the send; the map is
    // what tells the send those bytes are already in the bucket.
    saved.forEach((attachment, index) => {
      const file = savedFiles[index];
      if (file) localUploadsRef.current.set(file, attachment);
    });
    setUploadTick((tick) => tick + 1);
    try {
      // Read the list after the uploads, not before: a second pick that landed
      // meanwhile must not be dropped by this save.
      await composerDraft.setAttachments([...uploadedRef.current, ...saved], scope, id);
    } catch (error) {
      // The draft refused the files (the member's storage is full): forget
      // the objects and local map, and keep the bytes staged so a send can
      // still try.
      saved.forEach((attachment, index) => {
        const file = savedFiles[index];
        if (file && localUploadsRef.current.get(file) === attachment) {
          localUploadsRef.current.delete(file);
        }
      });
      setUploadTick((tick) => tick + 1);
      await removeChatAttachmentObjects(saved.map((attachment) => attachment.storagePath));
      failure = error instanceof Error ? error.message : CHAT_THREAD_COPY.sendFailed;
    }

    if (failure) setNotice(failure);
  }

  /** Take a local pick off the draft; only its own upload leaves the bucket. */
  function removePicked(file: File) {
    const attachment = localUploadsRef.current.get(file);
    if (!attachment) {
      // Still uploading: the landing code is what will throw its object away.
      removedFilesRef.current.add(file);
      return;
    }

    localUploadsRef.current.delete(file);
    setUploadTick((tick) => tick + 1);
    void composerDraft
      .setAttachments(uploadedRef.current.filter((candidate) => candidate !== attachment))
      .then(() => removeChatAttachmentObjects([attachment.storagePath]))
      .catch((error) =>
        setNotice(error instanceof Error ? error.message : CHAT_THREAD_COPY.sendFailed)
      );
  }

  /** Take one restored file off the draft and out of the bucket. */
  async function removeUploaded(index: number) {
    const target = restoredUploaded[index];
    if (!target) return;

    try {
      await composerDraft.setAttachments(
        uploadedRef.current.filter((candidate) => candidate !== target)
      );
      await removeChatAttachmentObjects([target.storagePath]);
      setNotice(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : CHAT_THREAD_COPY.sendFailed);
    }
  }

  const fallbackTitle = () =>
    thread?.title ??
    assistantNameOr(remembered?.name ?? sessionAssistantName ?? ASSISTANT_PANEL_COPY.title);

  function previewPending(message: ChatMessage) {
    if (!message.conversationId) return;
    void previewOutgoingMessage(identity, message.conversationId, message, {
      title: fallbackTitle(),
      specialistKey: thread?.specialistKey ?? null,
    });
  }

  /**
   * Paints the first message of a draft panel and mints its hidden thread; the
   * pending hook takes the line over as soon as the thread has an id so the
   * stream, the stored row and the retry all belong to one turn.
   */
  async function paintAndSend(
    body: string,
    files: File[],
    fresh: File[],
    held: ChatAttachmentInput[],
    location?: ChatLocationInput
  ) {
    const mapped = new Set(localUploadsRef.current.values());
    const restored = held.filter((attachment) => !mapped.has(attachment));
    const target = threadIdRef.current ?? draftThreadRef.current ?? '';
    const pending = createPendingTurn(target, body, files, restored, location);
    draftUploadSourcesRef.current = {};
    restored.forEach((attachment, index) => {
      const pendingAttachment = pending.message.attachments[index];
      if (pendingAttachment) draftUploadSourcesRef.current[pendingAttachment.id] = attachment;
    });
    for (const [index, attachment] of pending.message.attachments.entries()) {
      if (index < restored.length) continue;
      const file = files[index - restored.length];
      if (file && typeof URL.createObjectURL === 'function') {
        draftPreviewsRef.current[attachment.id] = URL.createObjectURL(file);
      }
    }
    draftResumeRef.current = {
      body,
      files,
      fresh,
      held,
      ...(location ? { location } : {}),
    };
    setDraftPending(pending);
    setFailure(null);

    const id = await ensureThread();
    if (!id) {
      setDraftPending((current) => (current ? { ...current, status: 'failed' } : current));
      return;
    }

    const ready = { ...pending.message, conversationId: id };
    setDraftPending((current) =>
      current ? { ...current, message: { ...current.message, conversationId: id } } : current
    );
    void previewOutgoingMessage(identity, id, ready, {
      title: fallbackTitle(),
      specialistKey: thread?.specialistKey ?? null,
    });
    rememberThread(id);
    draftResumeRef.current = null;
    setDraftPending(null);
    const sent = await assistant.ask(body, fresh, {
      conversationId: id,
      attachments: held,
      ...(location ? { location } : {}),
      onPending: previewPending,
    });
    if (sent) {
      sentRef.current += 1;
      localUploadsRef.current.clear();
    }
  }

  function retryDraft() {
    const saved = draftResumeRef.current;
    if (!saved || assistant.isStreaming) return;
    setDraftPending((current) => (current ? { ...current, status: 'sending' } : current));
    void paintAndSend(saved.body, saved.files, saved.fresh, saved.held, saved.location);
  }

  function ask(body: string, files: File[]) {
    if (draftPending?.status === 'sending' && !threadIdRef.current && !draftThreadRef.current) {
      return;
    }
    // The field empties on the press, not on the answer (#1541).
    const held = uploadedRef.current;
    const fresh = files.filter((file) => !localUploadsRef.current.has(file));
    void composerDraft.clear();
    const existing = threadIdRef.current ?? draftThreadRef.current ?? composerDraft.conversationId;
    if (existing) {
      rememberThread(existing);
      void assistant.ask(body, fresh, {
        conversationId: existing,
        attachments: held,
        onPending: previewPending,
      });
      return;
    }
    void paintAndSend(body, files, fresh, held);
  }

  /** A shared point starts a turn with the point as the question's context. */
  function sendLocation(location: ChatLocationInput) {
    const existing = threadIdRef.current ?? draftThreadRef.current ?? composerDraft.conversationId;
    if (existing) {
      rememberThread(existing);
      void assistant.ask('', [], {
        conversationId: existing,
        location,
        onPending: previewPending,
      });
      return true;
    }
    void paintAndSend('', [], [], [], location);
    return true;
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
      const signed = await attachmentUrl(attachment, { download: true });
      if (!signed) {
        setNotice(CHAT_THREAD_COPY.downloadFailed);
        throw new Error('download unavailable');
      }
      try {
        await saveDownload({
          url: signed,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
        });
        setNotice(null);
      } catch (error) {
        setNotice(CHAT_THREAD_COPY.downloadFailed);
        throw error;
      }
    },
    [attachmentUrl]
  );

  const downloadMedia = useCallback(
    async (media: ChatMedia) => {
      const url = await mediaDownloadUrl(media);
      if (!url) {
        setNotice(CHAT_THREAD_COPY.downloadFailed);
        throw new Error('download unavailable');
      }
      try {
        await saveDownload({
          url,
          fileName: chatMediaFileName(media),
          mimeType: media.mimeType,
        });
        setNotice(null);
      } catch (error) {
        setNotice(CHAT_THREAD_COPY.downloadFailed);
        throw error;
      }
    },
    [mediaDownloadUrl]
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
    setOfflineOpen(false);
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
  const pendingVisible = draftPending ?? assistant.pending;
  const pendingComposer = state === 'pre' || (state === 'loading' && Boolean(pendingVisible));
  /** The server's own phase is the fallback after a reload; live frames win. */
  const livePhase = online ? (assistant.phase ?? thread?.turnPhase ?? null) : null;
  const phaseLine = livePhase
    ? livePhase.kind === 'tool'
      ? `${livePhase.activity[assistantVoice]}...`
      : livePhase.kind === 'thinking'
        ? assistantVoice === 'masculine'
          ? ASSISTANT_PANEL_COPY.thinkingMasculine
          : ASSISTANT_PANEL_COPY.thinkingFeminine
        : livePhase.kind === 'typing'
          ? assistantVoice === 'masculine'
            ? ASSISTANT_PANEL_COPY.typingMasculine
            : ASSISTANT_PANEL_COPY.typingFeminine
          : livePhase.kind === 'proposal'
            ? ASSISTANT_PANEL_COPY.needsYou
            : null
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

  const selectedMessages = selectedMessageIds
    .map((id) => messages.find((message) => message.id === id))
    .filter(
      (message): message is ChatMessage =>
        Boolean(message) && !message!.deletedAt && message!.senderKind !== 'system'
    );
  const selectedIdSet = new Set(selectedMessages.map((message) => message.id));
  const selectionMode = selectedMessages.length > 0;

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
            onDownload={(attachment) => void download(attachment).catch(() => undefined)}
            onOpen={(attachment) => {
              const index = viewerItems.findIndex((item) => item.id === attachment.id);
              openViewerAt(index);
            }}
            onOpenMedia={openMedia}
            resolveAttachmentUrl={attachmentUrl}
            resolveMediaUrl={mediaUrl}
            onDownloadMedia={(media) => void downloadMedia(media).catch(() => undefined)}
            onForwardMessage={forwardSingle}
            selectionMode={selectionMode}
            selectedIds={selectedIdSet}
            onToggleSelect={toggleSelection}
            onSelectMessage={enterSelection}
            onJumpToMessage={(messageId) => focusChatMessage(messageId)}
            /* The list is live by default: the panel and the thread share one
               announcement contract, so neither passes it. */
            attachmentOnlyLabel={ASSISTANT_PANEL_COPY.attachmentOnly}
            dismissOnNavigate={onDismiss}
            readOnly={offline}
            assistantVoice={assistantVoice}
            fallbackPhase={thread.turnPhase ?? null}
            online={online}
          />
        ) : pendingComposer ? (
          <div className="dialog-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-4">
            {pendingVisible ? (
              <PendingMessageRow
                message={pendingVisible.message}
                status={{
                  status: pendingVisible.status === 'failed' ? 'failed' : 'queued',
                }}
                error={draftPending ? failure : assistant.error}
                onRetry={draftPending ? retryDraft : assistant.retryPending}
                previewUrls={draftPreviewsRef.current}
                onOpenAttachment={(attachment) => {
                  const index = viewerItems.findIndex((item) => item.id === attachment.id);
                  openViewerAt(index);
                }}
              />
            ) : null}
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

        {state === 'ready' && thread && selectionMode ? (
          <ChatSelectionBar
            count={selectedMessages.length}
            onForward={() => setForwardMessages(selectedMessages)}
            onCancel={clearSelection}
          />
        ) : state === 'ready' && thread ? (
          <AssistantComposer
            assistant={assistant}
            quota={quota}
            onNeedQuota={loadQuota}
            draft={draft}
            onDraft={setDraft}
            onAsk={(body, files) => void ask(body, files)}
            uploaded={restoredUploaded}
            onRemoveUploaded={(index) => void removeUploaded(index)}
            onFileRemoved={removePicked}
            onStageFiles={(picked) => void stagePicked(picked)}
            onSendLocation={sendLocation}
            resolveConversationId={ensureThread}
            placeholder={ASSISTANT_PANEL_COPY.placeholder}
            sendLabel={ASSISTANT_PANEL_COPY.send}
            stopLabel={ASSISTANT_PANEL_COPY.stop}
            mode={composerMode}
          />
        ) : pendingComposer ? (
          <AssistantComposer
            assistant={{
              available: preState?.available ?? assistant.available ?? true,
              allowance: assistant.allowance ?? preState?.allowance ?? null,
              // A first turn that fails (offline, or a draft's files the server
              // will not take) is the ordinary failed-send sentence, not a
              // silent drop: the first screen is still the turn's surface (#2421).
              error: assistant.error,
              isStreaming: assistant.isStreaming,
              stop: assistant.stop,
            }}
            quota={FIRST_SCREEN_QUOTA}
            draft={draft}
            onDraft={setDraft}
            onAsk={(body, files) => ask(body, files)}
            uploaded={restoredUploaded}
            onRemoveUploaded={(index) => void removeUploaded(index)}
            onFileRemoved={removePicked}
            onStageFiles={(picked) => void stagePicked(picked)}
            onSendLocation={sendLocation}
            resolveConversationId={ensureThread}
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
          onDownload={(item) => {
            const found = messages
              .flatMap((message) => message.attachments)
              .find((attachment) => attachment.id === item.id);
            if (found) return download(found);
            const foundMedia = [
              ...messages.flatMap((message) => chatMediaList(message.media)),
              ...(assistant.media ?? []),
            ].find((media) => `media:${media.url}` === item.id);
            if (foundMedia) return downloadMedia(foundMedia);
            return (item.resolveDownloadUrl?.() ?? item.resolveUrl()).then((url) => {
              if (!url) throw new Error('download unavailable');
              return saveDownload({ url, fileName: item.fileName, mimeType: item.mimeType });
            });
          }}
          onForward={(item) => {
            const byMessageId = item.messageId
              ? messages.find((message) => message.id === item.messageId)
              : undefined;
            const byMediaUrl =
              byMessageId ??
              (item.id.startsWith('media:')
                ? messages.find((message) =>
                    chatMediaList(message.media).some(
                      (media) => media.url === item.id.slice('media:'.length)
                    )
                  )
                : undefined);
            if (byMediaUrl) setForwardMessages([byMediaUrl]);
          }}
          onJumpToMessage={(item) => {
            if (!item.messageId) return;
            setViewerIndex(null);
            if (!item.conversationId || item.conversationId === thread?.id) {
              focusChatMessage(item.messageId);
              return;
            }
            const conversationId = item.conversationId;
            onDismiss();
            void whenGuardDropped().then(() =>
              router.push(
                `/chats/${conversationId}?message=${encodeURIComponent(item.messageId ?? '')}`
              )
            );
          }}
        />
      )}

      {forwardMessages !== null && (
        <ChatForwardDialog
          open
          onOpenChange={(next) => {
            if (!next) setForwardMessages(null);
          }}
          sourceConversationId={forwardMessages[0]?.conversationId ?? thread?.id ?? threadId ?? ''}
          messages={forwardMessages}
          onSent={() => {
            clearSelection();
            setViewerIndex(null);
          }}
        />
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
