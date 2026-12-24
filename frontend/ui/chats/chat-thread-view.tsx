'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, EllipsisVertical, Send } from 'lucide-react';
import { toast } from 'sonner';

import { saveDownload } from '@/frontend/shared/download';
import { voiceNoteSaveFileName } from '@/frontend/shared/chat-audio/voice-file-name';

import { useChatThread } from '@/frontend/state/chats/use-chat-thread';
import { focusChatMessage } from '@/frontend/state/chats/chat-audio-focus';
import { useComposerDraft } from '@/frontend/state/use-composer-draft';
import { chatDraftKey } from '@/frontend/api/drafts/local-store';
import { CHAT_DRAFT_REMOTE } from '@/frontend/api/chats/drafts';
import {
  useChatAssistant,
  type ChatAssistantState,
} from '@/frontend/state/chats/use-chat-assistant';
import { useChatPresence } from '@/frontend/state/chats/use-chat-presence';
import { usePeerLastSeen } from '@/frontend/state/chats/use-peer-last-seen';
import { useSession } from '@/frontend/state/session-provider';
import { useOnlineStatus } from '@/frontend/state/use-online-status';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { useAssistantIdentity } from '@/frontend/state/assistant-identity-cache';
import { previewOutgoingMessage } from '@/frontend/api/chats/optimistic-preview';
import { ASSISTANT_DEFAULT_VOICE } from '@/shared/contracts/assistant-identity-constants';
import { useBackAction } from '@/frontend/ui/navbar/use-back';
import { archiveChat, blockChatUser, reportChat, unarchiveChat } from '@/frontend/api/chats';

import { getAssistantIdentity } from '@/frontend/api/assistant-identity';
import { PresenceAvatar } from '@/frontend/ui/shared/presence-avatar';
import { MemberHandle } from '@/frontend/ui/shared/member-handle';
import { LoadingThread } from '@/frontend/ui/shared/loading-skeletons';
import { PlusIcon } from '@/frontend/ui/shared/plus-icon';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { ReadFailureNotice } from '@/frontend/ui/shared/read-failure';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { Button } from '@/frontend/ui/primitives/button';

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
import type { ChatMedia } from '@/shared/contracts/chat-media';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/frontend/ui/primitives/dropdown-menu';
import { useKeyboardInset } from '@/frontend/ui/shared/keyboard-inset';
import { ReportChatDialog } from './report-chat-dialog';
import { AssistantMark } from './assistant-mark';
import { SpecialistMark } from './specialist-mark';
import { ASSISTANT_HOME_COPY } from '@/frontend/ui/assistant/assistant-home-copy';
import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';
import { assistantPhaseText } from './assistant-phase';
import { PresenceIndicator } from './presence-indicator';
import { LastSeenLine } from './last-seen';
import { assistantNameIn, assistantNameOr } from '@/frontend/ui/assistant/assistant-name';
import { AssistantComposer } from './chat-assistant-composer';
import { ChatComposer, type ChatComposerMode } from './chat-composer';
import {
  removeChatAttachmentObjects,
  uploadChatAttachment,
} from '@/frontend/transport/supabase/chat-attachments';
import { ChatFrame } from './chat-frame';
import { ChatMessageList } from './chat-message-list';
import { CHAT_FIELD_LABELS } from './chat-field-labels';
import { ATTACHMENT_REFUSALS, heldFiles, stageFiles } from './attachment-quota';
import { FIRST_SCREEN_QUOTA } from './first-screen-quota';
import { CHAT_THREAD_COPY } from './chat-thread-copy';
import { CHATS_LIST_COPY } from './chats-panel-copy';
import { chatAttachmentIsVoiceNote, chatVoiceNoteMaxMs } from '@/shared/contracts/chat-constants';
import type {
  ChatAttachment,
  ChatAttachmentInput,
  ChatAttachmentQuota,
  ChatLocationInput,
  ChatMessage,
  ChatPresenceState,
  ChatThread,
} from '@/shared/contracts/chat';

/**
 * What the bottom of the screen offers, derived from the thread's own state:
 *
 * - `answer`   they asked, I have not answered yet → accept / reject
 * - `waiting`  I asked, they have not answered → withdraw
 * - `blocked`  I blocked them → lift the block
 * - `closed`   refused or withdrawn → ask again on the same thread
 * - `write`    an active member of an active thread → composer
 * - `inactive` anything else → one sentence saying why
 */
export type ThreadState = 'answer' | 'waiting' | 'blocked' | 'closed' | 'write' | 'inactive';

/**
 * The viewer owns PDF.js, Highlight.js and the gesture code. None of that
 * belongs in a route's first load: the chunk is fetched on the first tap that
 * opens a file, so a thread of text reads as text.
 */
const FileViewer = dynamic(
  () => import('@/frontend/ui/viewer/file-viewer').then((module) => module.FileViewer),
  { ssr: false }
);

/** The forward picker is fetched on the first forward, never on the thread's first frame. */
const ChatForwardDialog = dynamic(
  () => import('./new-conversation-panel').then((module) => module.ChatForwardDialog),
  { ssr: false }
);
const ChatSelectionBar = dynamic(
  () => import('./new-conversation-panel').then((module) => module.ChatSelectionBar),
  { ssr: false }
);

/** A stable empty list, so the composer's props do not churn while a draft loads. */
const NO_UPLOADED: ChatAttachmentInput[] = [];

export function stateOf(thread: ChatThread): ThreadState {
  const mine = thread.me?.status ?? null;
  const closed = thread.status === 'declined' || thread.status === 'archived';

  if (closed) return 'closed';
  if (thread.status === 'requested') {
    return mine === 'requested' || mine === 'invited' ? 'answer' : 'waiting';
  }
  if (thread.blockedByMe) return 'blocked';
  if (thread.canWrite) return 'write';
  return 'inactive';
}

/** The counterpart in a direct thread, for the header and the actions. */
function counterpartOf(thread: ChatThread) {
  const meId = thread.me?.userId ?? null;
  // `participants` is required by the contract; the guard is for a row written
  // by an older schema, which painted the list's summary as a thread and took
  // the whole screen down with it (#1033).
  return (
    (thread.participants ?? []).find((participant) => participant.userId !== meId)?.peer ?? null
  );
}

/** What a waiting answer says: the request that started this thread. */
function inviteNote(thread: ChatThread): string {
  return CHAT_THREAD_COPY.inviteDirect.replace('{title}', thread.title);
}

/**
 * The live sentence a peer's state draws, in the thread's own words (#819).
 *
 * The copy source owns both strings, and the app reads the same two, so the
 * header cannot word a recording differently from the list. `CHAT_THREAD_COPY`
 * is named here rather than retyped, which is what `check:parity` enforces.
 */
function presenceText(state: ChatPresenceState | null): string | null {
  if (!state) return null;
  return state === 'recording' ? CHAT_THREAD_COPY.recordingNow : CHAT_THREAD_COPY.typingNow;
}

/**
 * `/chats/[id]`: one thread, drawn from the same contract the tab's rows come
 * from, so a member reads the same title and the same last line in both places.
 */
export function ChatThreadView({ conversationId }: { conversationId: string }) {
  /**
   * Whether the reader is pinned to the newest line. The list owns the scroll
   * anchor and the thread's hook owns the read, so the one ref is shared: a
   * line read at once while the reader is at the bottom, coalesced when they
   * are reading further up (#2262).
   */
  const atBottomRef = useRef(true);
  const {
    thread,
    messages,
    actions,
    isLoading,
    isSending,
    error,
    readFailed,
    hasOlder,
    pending,
    loadOlder,
    send,
    sendLocation,
    retrySend,
    attachmentUrl,
    mediaUrl,
    mediaDownloadUrl,
    edit,
    remove,
    respond,
    withdraw,
    request,
    unblock,
    resolveAction,
    grantableTools,
    grantedTools,
    grantTool,
    quota,
    loadQuota,
    refresh,
  } = useChatThread(conversationId, { pinned: atBottomRef });
  const router = useRouter();
  const searchParams = useSearchParams();
  /** The floating player's "take me back" names the line in the address. */
  const focusMessageId = searchParams.get('message');
  const { user, assistantName, assistantVoice } = useSession();
  const online = useOnlineStatus();
  const threadSpecialistIdentity = useAssistantIdentity(thread?.specialistKey ?? null);
  const { identity } = useLocalIdentity();
  /** A specialist's member-chosen name, shared by every thread of its type. */
  const [specialistName, setSpecialistName] = useState<string | null>(null);
  /**
   * A pencil hands the settled line to the composer instead of opening a second
   * field in the bubble (ADR-0248). The words that were in the field stay in a
   * ref, so Cancel gives them back untouched; staged files are only hidden
   * during the edit, never changed.
   */
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const stashedDraft = useRef<string | null>(null);
  /** The member's unsent words survive a reload; an edit is paused instead. */
  const composerDraft = useComposerDraft(chatDraftKey(conversationId), {
    enabled: editing === null,
    remote: CHAT_DRAFT_REMOTE,
  });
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
  /** This instance's send count, so an upload that lands after it is dropped. */
  const sentRef = useRef(0);
  /** A pick removed while its bytes were still uploading is not the draft's. */
  const removedFilesRef = useRef<Set<File>>(new Set());
  /** The thread this instance is drawing now, for uploads that land later. */
  const conversationRef = useRef(conversationId);
  conversationRef.current = conversationId;
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [forwardMessages, setForwardMessages] = useState<ChatMessage[] | null>(null);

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

  const isAssistant = thread?.kind === 'agent';
  const threadId = thread?.id ?? null;

  const assistant = useChatAssistant(conversationId, Boolean(isAssistant), () => {
    void refresh();
  });

  /**
   * The composer's meters, asked for when this screen opens a thread (#2325):
   * this is the screen that stages files and records a note, so it is the one
   * that pays the read. Until it lands, the field checks against the
   * deployment's ceiling and the server still refuses a file over the member's.
   */
  useEffect(() => {
    if (threadId && !quota) void loadQuota();
  }, [threadId, quota, loadQuota]);

  /** Every attachment in the thread, in reading order, is one swipe gallery. */
  const peerName = (() => {
    if (!thread || thread.kind !== 'direct') return null;
    const peer = counterpartOf(thread);
    return peer?.name ?? peer?.username ?? null;
  })();
  const assistantSenderName = thread?.specialistKey
    ? (specialistName ?? thread.title)
    : assistantNameOr(assistantName);
  const threadAttachments = useMemo(
    () =>
      messages.flatMap((message) =>
        message.attachments.map((attachment) => ({
          attachment,
          conversationId: message.conversationId,
          messageId: message.id,
          createdAt: message.createdAt,
          senderName:
            message.senderKind === 'agent'
              ? assistantSenderName
              : message.senderId === user?.id
                ? FILE_VIEWER_INLINE_COPY.selfSender
                : peerName,
          transcript: chatAttachmentIsVoiceNote(attachment.mimeType, attachment.fileName)
            ? message.body
            : null,
        }))
      ),
    [messages, assistantSenderName, peerName, user?.id]
  );
  const viewerItems = useMemo<FileViewerItem[]>(() => {
    const pending = assistant.pending;
    const pendingUrl = assistant.pendingUrl;
    const items = new Map<string, FileViewerItem>();
    for (const {
      attachment,
      conversationId,
      messageId,
      createdAt,
      senderName,
      transcript,
    } of threadAttachments) {
      items.set(attachment.id, {
        id: attachment.id,
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        byteSize: attachment.byteSize,
        conversationId,
        messageId,
        createdAt,
        ...(senderName ? { senderName } : {}),
        ...(attachment.width ? { width: attachment.width } : {}),
        ...(attachment.height ? { height: attachment.height } : {}),
        ...(transcript ? { transcript } : {}),
        resolveUrl: () => attachmentUrl(attachment),
        ...(fileViewerKind(attachment.mimeType, attachment.fileName) === 'pdf'
          ? {
              resolvePreviewUrl: (page: number, rotation?: number) =>
                chatAttachmentPreviewUrl(conversationId, attachment.id, page, rotation),
            }
          : {}),
        resolveDownloadUrl: () => attachmentUrl(attachment, { download: true }),
      });
    }
    // Generated media joins the same swipe gallery, stored and still streaming:
    // each descriptor carries its exact MIME and same-origin signed-URL route.
    const media = [
      ...messages.flatMap((message) =>
        chatMediaList(message.media).map((item) => ({ item, message }))
      ),
      ...(assistant.media ?? []).map((item) => ({ item, message: null })),
    ];
    for (const { item, message } of media) {
      const id = `media:${item.url}`;
      if (items.has(id)) continue;
      const location = chatMediaLocation(item.url);
      items.set(id, {
        id,
        fileName: chatMediaFileName(item),
        mimeType: item.mimeType,
        byteSize: item.byteSize ?? 0,
        ...(location.conversationId ? { conversationId: location.conversationId } : {}),
        ...(location.path ? { mediaPath: location.path } : {}),
        ...(message
          ? {
              messageId: message.id,
              createdAt: message.createdAt,
              senderName:
                message.senderKind === 'agent'
                  ? assistantSenderName
                  : message.senderId === user?.id
                    ? FILE_VIEWER_INLINE_COPY.selfSender
                    : peerName,
            }
          : {}),
        ...(item.transcript ? { transcript: item.transcript } : {}),
        resolveUrl: () => mediaUrl(item),
        ...(fileViewerKind(item.mimeType, chatMediaFileName(item)) === 'pdf' &&
        location.conversationId &&
        location.path
          ? {
              resolvePreviewUrl: (page: number, rotation?: number) =>
                chatMediaPreviewUrl(
                  location.conversationId!,
                  location.path!,
                  item.mimeType,
                  page,
                  rotation
                ),
            }
          : {}),
        resolveDownloadUrl: () => mediaDownloadUrl(item),
      });
    }
    // A line still on its way owns local previews and draft-restored files;
    // its bubble opens the same viewer as a settled message.
    if (pending) {
      for (const attachment of pending.message.attachments) {
        if (items.has(attachment.id)) continue;
        items.set(attachment.id, {
          id: attachment.id,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          byteSize: attachment.byteSize,
          conversationId: pending.message.conversationId || conversationId,
          messageId: pending.message.id,
          createdAt: pending.message.createdAt,
          ...(attachment.width ? { width: attachment.width } : {}),
          ...(attachment.height ? { height: attachment.height } : {}),
          resolveUrl: () => pendingUrl(attachment),
        });
      }
    }
    return [...items.values()];
  }, [
    threadAttachments,
    messages,
    assistant.media,
    assistant.pending,
    assistant.pendingUrl,
    conversationId,
    assistantSenderName,
    peerName,
    user?.id,
    attachmentUrl,
    mediaUrl,
    mediaDownloadUrl,
  ]);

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

  function openAttachment(attachment: ChatAttachment) {
    const index = viewerItems.findIndex((item) => item.id === attachment.id);
    openViewerAt(index);
  }

  function openMedia(media: ChatMedia) {
    const index = viewerItems.findIndex((item) => item.id === `media:${media.url}`);
    openViewerAt(index);
  }

  // The header calls a specialist by the name its member chose, not the title
  // the service wrote from the catalogue: every chat of the same type reads the
  // same row (ADR-0234 decision 2). A failed read leaves the title standing.
  useEffect(() => {
    if (!isAssistant || !thread?.specialistKey) {
      setSpecialistName(null);
      return;
    }
    let alive = true;
    void getAssistantIdentity(thread.specialistKey)
      .then((result) => {
        if (alive && result.success && result.identity?.customName) {
          setSpecialistName(result.identity.customName);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isAssistant, thread?.specialistKey]);

  // A composer that meets the on-screen keyboard is the whole point of the fixed
  // footer: Chrome and the Android shell shrink `100dvh` themselves
  // (`interactive-widget: resizes-content`), and this publishes the strip Safari
  // hides inside the visual viewport instead, which the surface's height takes
  // off (`app/chats/[id]/page.tsx`).
  useKeyboardInset();

  const state = useMemo(() => (thread ? stateOf(thread) : 'inactive'), [thread]);

  // Presence is joined for the conversation as soon as the member is known, not
  // once the read answers: the topic's own policy is the authority on whether
  // they may hear the peer (ADR-0167, amended by ADR-0171), and waiting for
  // `state === 'write'` only made the first keystroke queue behind the join
  // (#1332). While the read is in flight the join is speculative; a thread it
  // turns out to be closed in, or not a direct one, releases it again.
  const presenceEnabled = thread === null || (state === 'write' && thread.kind === 'direct');
  const { peer, noteTyping, noteRecording, stopTyping } = useChatPresence(
    conversationId,
    presenceEnabled ? (user?.id ?? null) : null
  );

  // A direct thread's header needs a fresh stamp; the assistant is always here
  // and a group has no single counterpart to report on (ADR 0212).
  const peerLastSeenAt = usePeerLastSeen(
    thread?.kind === 'direct' ? thread.id : '',
    thread?.kind === 'direct' ? (counterpartOf(thread)?.lastSeenAt ?? null) : null,
    thread?.kind === 'direct'
  );

  if (isLoading) {
    return <LoadingThread label={CHAT_THREAD_COPY.loading} />;
  }

  if (!thread && readFailed) {
    return <ThreadLoadFailure onRetry={() => void refresh()} />;
  }

  if (!thread || thread.kind === 'group') {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-card/60 px-4 py-14 text-center shadow-xs">
        <p className="text-sm font-bold text-foreground">{CHAT_THREAD_COPY.notFound}</p>
        <Link href="/chats" className="mt-3 text-xs font-bold text-primary hover:underline">
          {CHAT_THREAD_COPY.backToChats}
        </Link>
      </div>
    );
  }

  /** What the server holds that no local tile already draws, for the caps. */
  function heldStaged() {
    const mapped = new Set(localUploadsRef.current.values());
    return heldFiles(uploadedRef.current.filter((attachment) => !mapped.has(attachment)));
  }

  const counterpart = counterpartOf(thread);
  // The longest note this member's allowance can carry: the ceiling alone can
  // produce a WAV the composer refuses (the per-file limit is configurable).
  const meters = quota ?? FIRST_SCREEN_QUOTA;
  const recordLimitMs = chatVoiceNoteMaxMs(meters.fileBytes);
  /**
   * The live line under the name. نور's turn is the member's own request, so its
   * sentence comes from the assistant's words; a peer's comes from the thread's
   * copy source, where the app reads the same two strings.
   */
  const openAction = actions.some((action) => action.status === 'proposed');
  const agentVoice = thread.specialistKey
    ? (threadSpecialistIdentity?.voice ?? ASSISTANT_DEFAULT_VOICE)
    : assistantVoice;
  /** The server's projected phase fills the gap after a reload; live frames win. */
  const effectivePhase = online ? (assistant.phase ?? thread.turnPhase ?? null) : null;
  const presence =
    thread.kind === 'agent'
      ? (assistantPhaseText(effectivePhase, agentVoice) ??
        (openAction ? ASSISTANT_PANEL_COPY.needsYou : null))
      : presenceText(peer);

  async function sendWith(staged: File[]) {
    if (isSending) return;
    // The draft's uploaded objects travel as their own descriptors; the local
    // files keep their previews, and a pick still uploading is queued with its
    // bytes for the outbox rather than uploaded twice (#2419).
    const localUploads = localUploadsRef.current;
    const uploadedValues = new Set(localUploads.values());
    const restored = uploadedRef.current.filter((attachment) => !uploadedValues.has(attachment));
    const sent =
      localUploads.size > 0
        ? await send(draft, staged, restored, localUploads)
        : await send(draft, staged, restored);
    if (sent) {
      sentRef.current += 1;
      localUploads.clear();
      await composerDraft.clear();
      setFiles([]);
      stopTyping();
    }
  }

  async function handleSend() {
    await sendWith(files);
  }

  function startEdit(message: ChatMessage) {
    if (editing) return;
    stashedDraft.current = draft;
    // The pencil is about to take the field: persist the sentence it displaces
    // before the draft hook is paused for the edit.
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
        saveLabel: CHAT_THREAD_COPY.save,
        cancelLabel: CHAT_THREAD_COPY.cancel,
        saving: savingEdit,
        onSave: () => void saveEdit(),
        onCancel: cancelEdit,
      }
    : { kind: 'compose' };

  /** A finished clip joins the staged files, and the message goes at once. */
  function handleRecorded(clip: File) {
    if (!thread) return;
    const staged = stageFiles(files, [clip], meters, heldStaged());
    if ('refusal' in staged) {
      setNotice(staged.refusal);
      return;
    }
    setNotice(null);
    void sendWith(staged.files);
  }

  /**
   * A clip the microphone finished after an interruption. The member never
   * asked to send it, so it joins the staged files and waits for the send
   * button; the composer's toast says why it is there.
   */
  function handleRecovered(clip: File) {
    if (!thread) return;
    const staged = stageFiles(files, [clip], meters, heldStaged());
    if ('refusal' in staged) {
      setNotice(staged.refusal);
      return;
    }
    setNotice(null);
    setFiles(staged.files);
    void uploadPicked(thread.id, [clip]);
  }

  /**
   * Files are checked before they are uploaded, so a refusal is immediate
   * rather than a wasted byte: the file cap, the five-per-message cap, then the
   * three allowances — today, the caller's own, and the project's. The same
   * helper refuses the assistant's pick, so both composers word it identically.
   *
   * A picked file is uploaded at once and written to the draft (#2419), so the
   * other device restores the chip with the sentence. A pick made offline stays
   * on this device and uploads on the send, exactly as it always did.
   */
  function addFiles(picked: File[]) {
    if (picked.length === 0 || !thread) return;

    const staged = stageFiles(files, picked, meters, heldStaged());
    if ('refusal' in staged) {
      setNotice(staged.refusal);
      return;
    }
    setNotice(null);
    setFiles(staged.files);
    void uploadPicked(thread.id, picked);
  }

  /** Upload one pick, then make it the draft's; a refusal keeps the files here. */
  async function uploadPicked(target: string, picked: File[]) {
    const saved: ChatAttachmentInput[] = [];
    const savedFiles: File[] = [];
    // The draft this pick belongs to, even if the member opens another thread
    // before the bytes land: the scope travels with the upload, not the screen.
    const base = uploadedRef.current;
    const scopeKey = chatDraftKey(target);
    const generation = sentRef.current;
    let failure: string | null = null;

    for (const file of picked) {
      try {
        const attachment = await uploadChatAttachment(target, file);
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

    // Map the local files before the optimistic draft row renders, so the
    // uploaded chips never draw beside their own local tiles while the save is
    // in flight. The tile keeps its local preview until send; the map is what
    // tells the send those bytes are already in the bucket.
    const mapped = conversationRef.current === target;
    if (mapped) {
      saved.forEach((attachment, index) => {
        const file = savedFiles[index];
        if (file) localUploadsRef.current.set(file, attachment);
      });
      setUploadTick((tick) => tick + 1);
    }
    try {
      await composerDraft.setAttachments([...base, ...saved], scopeKey);
    } catch (error) {
      // The draft refused the files (the member's storage is full): forget
      // the objects and local map, and keep the bytes staged so a send can
      // still try.
      if (mapped) {
        saved.forEach((attachment, index) => {
          const file = savedFiles[index];
          if (file && localUploadsRef.current.get(file) === attachment) {
            localUploadsRef.current.delete(file);
          }
        });
        setUploadTick((tick) => tick + 1);
      }
      await removeChatAttachmentObjects(saved.map((attachment) => attachment.storagePath));
      failure = error instanceof Error ? error.message : ATTACHMENT_REFUSALS.total;
    }

    if (failure) setNotice(failure);
  }

  /** Take a staged file off the draft; only its own bytes leave the bucket. */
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
        setNotice(error instanceof Error ? error.message : ATTACHMENT_REFUSALS.total)
      );
  }

  /** The member thread's composer names a tile by its place in the staged list. */
  function removeFile(index: number) {
    const file = files[index];
    if (!file) return;

    setFiles((current) => current.filter((_, at) => at !== index));
    removePicked(file);
  }

  /** Take one restored file off the draft and out of the bucket. */
  async function removeUploaded(index: number) {
    const current = uploadedRef.current.filter((candidate) => !mappedLocal.has(candidate));
    const target = current[index];
    if (!target) return;

    try {
      await composerDraft.setAttachments(
        uploadedRef.current.filter((candidate) => candidate !== target)
      );
      await removeChatAttachmentObjects([target.storagePath]);
      setNotice(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : ATTACHMENT_REFUSALS.total);
    }
  }

  /**
   * A chip hands the browser a URL: the queued bytes from the device when the
   * line is still owed (#1033), otherwise the server's minute-long one.
   */
  async function handleDownload(attachment: ChatAttachment) {
    try {
      const url = await attachmentUrl(attachment, { download: true });
      if (!url) throw new Error('download unavailable');
      await saveDownload({
        url,
        fileName: voiceNoteSaveFileName(attachment.fileName),
        mimeType: attachment.mimeType,
      });
      setNotice(null);
      toast.success(CHAT_THREAD_COPY.downloadSaved, { id: 'chat-download' });
    } catch (error) {
      setNotice(CHAT_THREAD_COPY.downloadFailed);
      toast.error(CHAT_THREAD_COPY.downloadFailed, { id: 'chat-download' });
      throw error;
    }
  }

  async function handleDownloadMedia(media: ChatMedia) {
    try {
      const url = await mediaDownloadUrl(media);
      if (!url) throw new Error('download unavailable');
      await saveDownload({
        url,
        fileName: chatMediaFileName(media),
        mimeType: media.mimeType,
      });
      setNotice(null);
      toast.success(CHAT_THREAD_COPY.downloadSaved, { id: 'chat-download' });
    } catch (error) {
      setNotice(CHAT_THREAD_COPY.downloadFailed);
      toast.error(CHAT_THREAD_COPY.downloadFailed, { id: 'chat-download' });
      throw error;
    }
  }

  /**
   * Runs a dialog's action, keeping the dialog open with its spinner. A write
   * that rejects is the same sentence as one that refuses: the spinner always
   * clears, because a dialog stuck mid-confirm has no way out.
   */
  async function run(action: () => Promise<string | null>, close: boolean) {
    setBusy(true);
    let failure: string | null = null;
    try {
      failure = await action();
    } catch (error) {
      failure =
        error instanceof Error && error.message ? error.message : CHAT_THREAD_COPY.requestFailed;
    } finally {
      setBusy(false);
      setNotice(failure);
      if (close) setConfirm(null);
    }
  }

  /**
   * Archive is a column, never a delete (#2011), so the thread leaves the list
   * and its messages stay. The member goes back to the Chats tab after putting
   * it away; a restore, which happens from the hub, refreshes in place.
   */
  async function setArchived(archived: boolean) {
    await run(async () => {
      try {
        const result = archived
          ? await archiveChat(conversationId)
          : await unarchiveChat(conversationId);
        if (!result.success) return result.error ?? CHAT_THREAD_COPY.requestFailed;
        if (archived) router.push('/chats');
        else await refresh();
        return null;
      } catch (error) {
        return error instanceof Error && error.message
          ? error.message
          : CHAT_THREAD_COPY.requestFailed;
      }
    }, false);
  }

  const dialogs: Record<Confirm['kind'], { title: string; message: string; label: string }> = {
    accept: {
      title: CHATS_LIST_COPY.confirmAcceptTitle,
      message: CHATS_LIST_COPY.acceptDirectMessage.replace('{title}', thread.title),
      label: CHATS_LIST_COPY.accept,
    },
    decline: {
      title: CHATS_LIST_COPY.confirmDeclineTitle,
      message: CHATS_LIST_COPY.declineDirectMessage,
      label: CHATS_LIST_COPY.decline,
    },
    withdraw: {
      title: CHAT_THREAD_COPY.withdrawTitle,
      message: CHAT_THREAD_COPY.withdrawMessage,
      label: CHAT_THREAD_COPY.withdraw,
    },
    block: {
      title: CHAT_THREAD_COPY.blockTitle.replace('{title}', thread.title),
      message: CHAT_THREAD_COPY.blockMessage,
      label: CHAT_THREAD_COPY.block,
    },
    deleteMessage: {
      title: CHAT_THREAD_COPY.deleteMessageTitle,
      message: CHAT_THREAD_COPY.deleteMessageMessage,
      label: CHAT_THREAD_COPY.delete,
    },
  };

  const selectedMessages = selectedMessageIds
    .map((id) => messages.find((message) => message.id === id))
    .filter(
      (message): message is ChatMessage =>
        Boolean(message) && !message!.deletedAt && message!.senderKind !== 'system'
    );
  const selectedIdSet = new Set(selectedMessages.map((message) => message.id));
  const selectionMode = selectedMessages.length > 0;

  return (
    <ChatFrame
      header={
        <ThreadHeader
          thread={thread}
          counterpart={counterpart}
          presence={presence}
          lastSeenAt={peerLastSeenAt}
          onReport={() => setReporting(true)}
          onBlock={() => setConfirm({ kind: 'block' })}
          onArchive={() => void setArchived(thread.archivedAt == null)}
          onNewChat={() =>
            router.push(
              thread.specialistKey
                ? `/chats/new?specialist=${encodeURIComponent(thread.specialistKey)}`
                : '/chats/new'
            )
          }
          specialistName={specialistName}
        />
      }
      footer={
        selectionMode ? (
          <ChatSelectionBar
            count={selectedMessages.length}
            onForward={() => setForwardMessages(selectedMessages)}
            onCancel={clearSelection}
          />
        ) : (
          <ThreadFooter
            thread={thread}
            state={state}
            counterpart={counterpart}
            quota={quota}
            draft={draft}
            files={files}
            uploaded={restoredUploaded}
            isSending={isSending}
            assistant={assistant}
            onDraft={setDraft}
            onTyping={noteTyping}
            onDraftEmpty={stopTyping}
            onAddFiles={addFiles}
            onStageFiles={(picked) => void uploadPicked(thread.id, picked)}
            onRemoveFile={removeFile}
            onFileRemoved={removePicked}
            onRemoveUploaded={(index) => void removeUploaded(index)}
            onSend={() => void handleSend()}
            onSendLocation={(location) =>
              isAssistant
                ? assistant.ask('', [], { conversationId, location })
                : sendLocation(location)
            }
            mode={composerMode}
            onRecorded={handleRecorded}
            onRecovered={handleRecovered}
            onRecording={noteRecording}
            recordLimitMs={recordLimitMs}
            onAsk={(body, staged) => {
              // The field empties on the press, not on the answer (#1541): the line
              // is already in the thread, and a question that fails keeps its own
              // bubble with a retry rather than the words coming back here. The
              // draft's stored files travel with the turn, and only a pick that
              // never reached the bucket is uploaded here (#2421).
              const held = uploadedRef.current;
              const fresh = staged.filter((file) => !localUploadsRef.current.has(file));
              void composerDraft.clear();
              void assistant
                .ask(body, fresh, {
                  attachments: held,
                  onPending: (message) => {
                    void previewOutgoingMessage(identity, conversationId, message, {
                      title: thread.title,
                      specialistKey: thread.specialistKey ?? null,
                    });
                  },
                })
                .then((sent) => {
                  if (sent) {
                    sentRef.current += 1;
                    localUploadsRef.current.clear();
                  }
                });
            }}
            onAccept={() => setConfirm({ kind: 'accept' })}
            onDecline={() => setConfirm({ kind: 'decline' })}
            onWithdraw={() => setConfirm({ kind: 'withdraw' })}
            onRequest={() => void run(request, false)}
            onUnblock={() => counterpart && void run(() => unblock(counterpart.id), false)}
          />
        )
      }
    >
      {(notice || error) && (
        <p
          role="alert"
          className="shrink-0 border-b border-border/40 bg-muted/40 px-4 py-2 text-xs font-medium text-foreground/80"
        >
          {error ?? notice}
        </p>
      )}

      {/*
        The message list is the only thing that scrolls: the header and the
        composer are the surface's two fixed edges, the way they are in WhatsApp
        and Telegram, at every width (#1021). The page itself never scrolls here,
        so the composer cannot be scrolled away from the keyboard.

        No bar on a phone or tablet — `dialog-scrollbar-touch-none` drops it below
        `lg`, where the gesture is the affordance and `:active` painted the strip
        mid-swipe — and a thin bar above `lg` the moment the pointer is over the
        list, which is the `.dialog-scrollbar` pair the composers use.

        The rows, the days between them, the older page and the scroll contract
        are `ChatMessageList`'s, so the floating panel (ADR-0143) draws the same
        conversation rather than a second copy of it (#1562).
      */}
      <ChatMessageList
        thread={thread}
        messages={messages}
        isMine={(message) => Boolean(user && message.senderId === user.id)}
        actions={actions}
        assistant={assistant}
        peerPresence={thread.kind === 'direct' ? presence : null}
        pending={pending}
        hasOlder={hasOlder}
        onLoadOlder={loadOlder}
        onRetry={retrySend}
        onResolve={resolveAction}
        grantableTools={grantableTools}
        grantedTools={grantedTools}
        onGrant={grantTool}
        onEditStart={startEdit}
        onDelete={(id) => setConfirm({ kind: 'deleteMessage', messageId: id })}
        onDownload={(attachment) => void handleDownload(attachment).catch(() => undefined)}
        onOpen={openAttachment}
        onOpenMedia={openMedia}
        resolveAttachmentUrl={attachmentUrl}
        resolveMediaUrl={mediaUrl}
        onDownloadMedia={(media) => void handleDownloadMedia(media).catch(() => undefined)}
        onForwardMessage={forwardSingle}
        selectionMode={selectionMode}
        selectedIds={selectedIdSet}
        onToggleSelect={toggleSelection}
        onSelectMessage={enterSelection}
        onJumpToMessage={(messageId) => focusChatMessage(messageId)}
        className="dialog-scrollbar-touch-none"
        atBottom={atBottomRef}
        focusMessageId={focusMessageId}
        assistantVoice={agentVoice}
        fallbackPhase={thread.kind === 'agent' ? (thread.turnPhase ?? null) : null}
        online={online}
      />

      {confirm && (
        <ConfirmDialog
          open
          title={dialogs[confirm.kind].title}
          message={dialogs[confirm.kind].message}
          confirmLabel={dialogs[confirm.kind].label}
          cancelLabel={CHATS_LIST_COPY.cancel}
          isConfirming={busy}
          variant={
            confirm.kind === 'block' ||
            confirm.kind === 'decline' ||
            confirm.kind === 'withdraw' ||
            confirm.kind === 'deleteMessage'
              ? 'danger'
              : 'default'
          }
          onCancel={() => {
            setConfirm(null);
            setNotice(null);
          }}
          onConfirm={() => {
            if (confirm.kind === 'accept') void run(() => respond('accept'), true);
            else if (confirm.kind === 'decline') void run(() => respond('decline'), true);
            else if (confirm.kind === 'withdraw') void run(withdraw, true);
            else if (confirm.kind === 'deleteMessage') {
              const id = confirm.messageId;
              void run(() => remove(id), true);
            } else if (confirm.kind === 'block') {
              void run(async () => {
                if (!counterpart) return null;
                try {
                  await blockChatUser(counterpart.id);
                  return null;
                } catch (error) {
                  return error instanceof Error && error.message
                    ? error.message
                    : CHAT_THREAD_COPY.blockFailed;
                }
              }, true);
            }
          }}
        />
      )}

      <ReportChatDialog
        open={reporting}
        isSubmitting={busy}
        onCancel={() => setReporting(false)}
        onReport={(reason) => {
          setBusy(true);
          void (async () => {
            try {
              const result = await reportChat(conversationId, reason, counterpart?.id ?? null);
              setNotice(
                result.success
                  ? CHAT_THREAD_COPY.reportSent
                  : (result.error ?? CHAT_THREAD_COPY.reportFailed)
              );
            } catch (error) {
              setNotice(
                error instanceof Error && error.message
                  ? error.message
                  : CHAT_THREAD_COPY.reportFailed
              );
            } finally {
              setBusy(false);
              setReporting(false);
            }
          })();
        }}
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
            const found = threadAttachments.find((row) => row.attachment.id === item.id);
            if (found) return handleDownload(found.attachment);
            const foundMedia = [
              ...messages.flatMap((message) => chatMediaList(message.media)),
              ...(assistant.media ?? []),
            ].find((media) => `media:${media.url}` === item.id);
            if (foundMedia) return handleDownloadMedia(foundMedia);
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
            focusChatMessage(item.messageId);
          }}
        />
      )}

      {forwardMessages !== null && (
        <ChatForwardDialog
          open
          onOpenChange={(next) => {
            if (!next) setForwardMessages(null);
          }}
          sourceConversationId={conversationId}
          messages={forwardMessages}
          onSent={() => {
            clearSelection();
            setViewerIndex(null);
          }}
        />
      )}
    </ChatFrame>
  );
}

type Confirm =
  | { kind: 'accept' }
  | { kind: 'decline' }
  | { kind: 'withdraw' }
  | { kind: 'block' }
  | { kind: 'deleteMessage'; messageId: string };

/** A failed cold read still gives the member the way back out of the screen. */
function ThreadLoadFailure({ onRetry }: { onRetry: () => void }) {
  const goBack = useBackAction('/chats');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-1 border-b border-border/40 px-2 py-2">
        <button
          type="button"
          onClick={goBack}
          aria-label={CHAT_THREAD_COPY.backToChats}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
        >
          <ArrowRight className="size-5" aria-hidden="true" />
        </button>
        <span className="truncate text-sm font-bold text-foreground">
          {CHAT_THREAD_COPY.loadFailed}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto p-4">
        <ReadFailureNotice
          failure={{ offline: false, message: CHAT_THREAD_COPY.loadFailed }}
          variant="block"
          onRetry={onRetry}
          className="w-full max-w-md"
        />
      </div>
    </div>
  );
}

function ThreadHeader({
  thread,
  counterpart,
  presence,
  lastSeenAt,
  onReport,
  onBlock,
  onArchive,
  onNewChat,
  specialistName,
}: {
  thread: ChatThread;
  counterpart: ReturnType<typeof counterpartOf>;
  /** The live line under the name, or null when the peer is idle. */
  presence: string | null;
  /** The peer's last seen, polled while the thread is open (ADR 0212). */
  lastSeenAt: string | null;
  onReport: () => void;
  onBlock: () => void;
  /** Put the thread away, or bring it back (#2011). */
  onArchive: () => void;
  /** Open a fresh draft for the same assistant, leaving this chat intact. */
  onNewChat: () => void;
  /** A specialist's member-chosen name; shared by every chat of its type. */
  specialistName?: string | null;
}) {
  const goBack = useBackAction('/chats');
  const { assistantName, assistantVoice, assistantAvatarUrl } = useSession();
  const specialistIdentity = useAssistantIdentity(thread.specialistKey);
  /**
   * The general assistant is named by the member; a specialist thread carries
   * the title the service wrote once from its catalogue key (#2011), so the
   * header reads that instead of calling every assistant by the general name.
   */
  const agentLabel = thread.specialistKey
    ? (specialistName ?? thread.title)
    : assistantNameOr(assistantName);

  // The header is the site's reference for these words (ADR 0212): one object,
  // read from the thread's own copy source and handed to the line it draws. The
  // assistant's line follows the voice of the assistant whose thread this is:
  // a specialist's own row, or the deployment default when it has none. It never
  // borrows the general assistant's choice (ADR-0228 decision 5, ADR-0229).
  const agentVoice = thread.specialistKey
    ? (specialistIdentity?.voice ?? ASSISTANT_DEFAULT_VOICE)
    : assistantVoice;
  const lastSeenLabels = {
    onlineNow: CHAT_THREAD_COPY.onlineNow,
    onlineNowMasculine: CHAT_THREAD_COPY.onlineNowMasculine,
    onlineNowFeminine: CHAT_THREAD_COPY.onlineNowFeminine,
    // The assistant's line follows the voice the member chose (ADR-0229); the
    // others are about a member and read the same.
    assistantOnline:
      agentVoice === 'masculine'
        ? CHAT_THREAD_COPY.assistantOnlineMasculine
        : CHAT_THREAD_COPY.assistantOnline,
    lastSeenToday: CHAT_THREAD_COPY.lastSeenToday,
    lastSeenYesterday: CHAT_THREAD_COPY.lastSeenYesterday,
    lastSeenOn: CHAT_THREAD_COPY.lastSeenOn,
  };

  /**
   * The member this thread is about, when the site has a page for them.
   *
   * WhatsApp and Telegram both open the contact from the header, and the site's
   * own answer to "who is this" is `/u/[username]` — the same page the community
   * links to. `verified` is exactly the gate that page applies (a hidden or
   * unverified member is 404 there), so the header links only where the link
   * leads somewhere, and a member without a profile keeps a plain title.
   *
   * نور's thread has a page of its own too (ADR-0224): the header is the door to
   * `/assistant`, in the full page exactly as in the floating panel.
   */
  const profileHref =
    thread.kind === 'direct' && counterpart?.verified
      ? `/u/${encodeURIComponent(counterpart.username)}`
      : null;
  const headingHref =
    thread.kind === 'agent'
      ? thread.specialistKey
        ? `/assistant?specialist=${encodeURIComponent(thread.specialistKey)}`
        : '/assistant'
      : profileHref;
  const heading = (
    <>
      {thread.kind === 'agent' ? (
        thread.specialistKey ? (
          <SpecialistMark
            variant={thread.specialistMarkVariant ?? 1}
            name={thread.specialistName ?? agentLabel}
            avatarUrl={specialistIdentity?.avatarUrl}
            className="size-9"
            online
          />
        ) : (
          <AssistantMark className="size-9" avatarUrl={assistantAvatarUrl} online />
        )
      ) : (
        counterpart && (
          <PresenceAvatar
            name={counterpart.name ?? counterpart.username}
            avatarUrl={counterpart.avatarUrl}
            size="sm"
            ring={false}
            lastSeenAt={lastSeenAt}
            gender={counterpart.gender ?? null}
          />
        )
      )}

      <div className="min-w-0 flex-1 text-start">
        <p className="truncate text-sm font-bold text-foreground">
          {thread.kind === 'agent' ? agentLabel : thread.title}
        </p>
        {/*
          One slot, three sentences: writing/recording wins while it lasts,
          then the last-seen line (or نور's always-available line) takes the
          handle's place. The header's height is the avatar's (36px) either
          way, so nothing jumps (#816, ADR-0165, ADR-0212).
        */}
        {presence ? (
          <PresenceIndicator
            label={presence}
            className="text-xs"
            /* The list is the thread's log, and on the assistant's thread this
               line repeats the phase the in-list indicator already announces —
               one turn, one voice. A peer's typing line has no twin in the
               list, so it keeps its own region. */
            live={thread.kind !== 'agent'}
          />
        ) : thread.kind === 'agent' ? (
          <LastSeenLine labels={lastSeenLabels} alwaysOnline />
        ) : lastSeenAt ? (
          <LastSeenLine
            labels={lastSeenLabels}
            lastSeenAt={lastSeenAt}
            gender={counterpart?.gender ?? null}
          />
        ) : counterpart ? (
          <MemberHandle as="p" username={counterpart.username} />
        ) : null}
      </div>
    </>
  );

  /**
   * Archive belongs to the specialist fleet (#2011): archiving one frees its
   * slot. The general assistant is the product's front door and stays; a
   * person-to-person thread is the pair, so its exits are leave, decline and
   * block rather than one side hiding it for both. A member thread adds report;
   * a direct one adds block. The assistant's thread has nothing reportable (the
   * only other writer is the server's model, #817) and no counterpart to block.
   */
  const canArchive = thread.kind === 'agent' && Boolean(thread.specialistKey);
  const menuItems =
    (thread.kind !== 'agent' ? 1 : 0) +
    (thread.kind === 'direct' && counterpart ? 1 : 0) +
    (canArchive ? 1 : 0);

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-border/40 bg-card px-3 py-3">
        {/*
        The thread's own back control, and the only one on this page: the
        floating header stands down here (`SecondaryHeader`). It runs the app's
        shared back decision rather than a link, because a `Link` to the chats
        tab *pushes*: open a thread from the tab, press back, and the tab and
        the thread take turns forever. Back pops the entry the thread was opened
        from when there is one, and replaces itself with the tab when there is
        not — like WhatsApp's conversation screen.
      */}
        <button
          type="button"
          onClick={goBack}
          aria-label="العودة إلى المحادثات"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
        >
          <ArrowRight className="size-5" aria-hidden="true" />
        </button>

        {headingHref ? (
          <Link
            href={headingHref}
            aria-label={
              thread.kind === 'agent'
                ? assistantNameIn(
                    thread.specialistKey
                      ? ASSISTANT_HOME_COPY.openSpecialist
                      : ASSISTANT_HOME_COPY.openPage,
                    agentLabel
                  )
                : undefined
            }
            className="-mx-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-1 transition-safe hover:bg-muted/40 focus-ring"
          >
            {heading}
          </Link>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{heading}</div>
        )}

        {thread.kind === 'agent' && (
          <button
            type="button"
            onClick={onNewChat}
            aria-label={ASSISTANT_HOME_COPY.newThread}
            data-visual="assistant-new-chat"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
          >
            <PlusIcon className="size-5" />
          </button>
        )}

        {menuItems > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={CHAT_THREAD_COPY.options}
                className="rounded-lg p-1.5 text-muted-foreground transition-safe hover:bg-accent hover:text-foreground"
              >
                <EllipsisVertical size={18} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {canArchive && (
                <DropdownMenuItem
                  onSelect={onArchive}
                  className="text-xs font-medium text-foreground"
                >
                  {thread.archivedAt ? CHAT_THREAD_COPY.unarchive : CHAT_THREAD_COPY.archive}
                </DropdownMenuItem>
              )}
              {/* Nothing in an assistant thread is reportable: the only other
                writer is the server's own model (#817). */}
              {thread.kind !== 'agent' && (
                <DropdownMenuItem
                  onSelect={onReport}
                  className="text-xs font-medium text-foreground"
                >
                  {CHAT_THREAD_COPY.report}
                </DropdownMenuItem>
              )}
              {counterpart && (
                <DropdownMenuItem
                  onSelect={onBlock}
                  className="text-xs font-medium text-destructive"
                >
                  {CHAT_THREAD_COPY.blockUser.replace('{username}', counterpart.username)}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </>
  );
}

function ThreadFooter({
  thread,
  state,
  counterpart,
  quota,
  draft,
  files,
  uploaded,
  isSending,
  assistant,
  onDraft,
  onTyping,
  onDraftEmpty,
  onAddFiles,
  onStageFiles,
  onRemoveFile,
  onFileRemoved,
  onRemoveUploaded,
  onSend,
  onSendLocation,
  mode,
  onRecorded,
  onRecovered,
  onRecording,
  recordLimitMs,
  onAsk,
  onAccept,
  onDecline,
  onWithdraw,
  onRequest,
  onUnblock,
}: {
  thread: ChatThread;
  state: ThreadState;
  counterpart: ReturnType<typeof counterpartOf>;
  /** The composer's meters, read on this screen when it opens (#2325). */
  quota: ChatAttachmentQuota | null;
  draft: string;
  files: File[];
  /** The draft's already-uploaded files, drawn beside the local ones (#2419). */
  uploaded: ChatAttachmentInput[];
  isSending: boolean;
  assistant: ChatAssistantState;
  onDraft: (value: string) => void;
  /** A keystroke: the typing channel throttles, so every change may call this. */
  onTyping: () => void;
  /** The draft became empty: the peer's line goes now rather than on its window. */
  onDraftEmpty: () => void;
  onAddFiles: (files: File[]) => void;
  /** Upload the assistant thread's pick into the draft at once (#2421). */
  onStageFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  /** A local assistant pick left its tile, so its draft object goes too. */
  onFileRemoved: (file: File) => void;
  onRemoveUploaded: (index: number) => void;
  onSend: () => void;
  /** The member's own point, shared from the attachment sheet (ADR-0267). */
  onSendLocation: (location: ChatLocationInput) => Promise<boolean> | boolean;
  mode: ChatComposerMode;
  onRecorded: (clip: File) => void;
  /** An interrupted clip, staged unsent rather than sent by itself. */
  onRecovered: (clip: File) => void;
  /** The microphone opened or closed, for the peer's live line. */
  onRecording: (recording: boolean) => void;
  /** The longest note the member's per-file allowance can carry. */
  recordLimitMs: number;
  onAsk: (body: string, files: File[]) => void;
  onAccept: () => void;
  onDecline: () => void;
  onWithdraw: () => void;
  onRequest: () => void;
  onUnblock: () => void;
}) {
  // The assistant owns its composer: a locked or spent state is a sentence rather
  // than a disabled input with no reason. Its row is the same `ChatComposer` the
  // member thread draws (ADR-0127).
  if (thread.kind === 'agent') {
    return (
      <AssistantComposer
        assistant={assistant}
        quota={quota}
        draft={draft}
        onDraft={onDraft}
        onAsk={onAsk}
        uploaded={uploaded}
        onRemoveUploaded={onRemoveUploaded}
        onFileRemoved={onFileRemoved}
        onStageFiles={onStageFiles}
        onSendLocation={onSendLocation}
        conversationId={thread.id}
        stopLabel={ASSISTANT_PANEL_COPY.stop}
        mode={mode}
      />
    );
  }

  if (state === 'write') {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSend();
        }}
        className="shrink-0 space-y-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      >
        <ChatComposer
          value={draft}
          onValueChange={onDraft}
          onTyping={onTyping}
          onDraftEmpty={onDraftEmpty}
          onSend={onSend}
          files={files}
          uploaded={uploaded}
          onAddFiles={onAddFiles}
          onRemoveFile={onRemoveFile}
          onRemoveUploaded={onRemoveUploaded}
          onSendLocation={onSendLocation}
          conversationId={thread.id}
          onRecorded={onRecorded}
          onRecovered={onRecovered}
          onRecordingChange={onRecording}
          maxDurationMs={recordLimitMs}
          disabled={isSending}
          placeholder={CHAT_THREAD_COPY.placeholder}
          ariaLabel={CHAT_THREAD_COPY.messageLabel}
          sendLabel={CHAT_THREAD_COPY.send}
          sendIcon={<Send size={16} />}
          recordLabel={CHAT_THREAD_COPY.recordLabel}
          stopLabel={CHAT_THREAD_COPY.stopRecording}
          cancelLabel={CHAT_THREAD_COPY.cancelRecording}
          fieldLabels={CHAT_FIELD_LABELS}
          mode={mode}
        />
      </form>
    );
  }

  if (state === 'answer') {
    return (
      <div className="shrink-0 space-y-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <p className="text-center text-xs text-muted-foreground">{inviteNote(thread)}</p>
        <div className="flex items-center justify-center gap-2">
          <Button type="button" variant="hero" onClick={onAccept} className="h-11 px-6 text-sm">
            {CHATS_LIST_COPY.accept}
          </Button>
          <Button type="button" variant="outline" onClick={onDecline} className="h-11 px-6 text-sm">
            {CHATS_LIST_COPY.decline}
          </Button>
        </div>
      </div>
    );
  }

  if (state === 'waiting') {
    return (
      <div className="shrink-0 space-y-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <p className="text-center text-xs text-muted-foreground">
          {CHAT_THREAD_COPY.waitingComposer.replace('{title}', thread.title)}
        </p>
        <div className="flex justify-center">
          <Button type="button" variant="outline" onClick={onWithdraw} className="h-11 px-6">
            {CHAT_THREAD_COPY.withdraw}
          </Button>
        </div>
      </div>
    );
  }

  if (state === 'blocked') {
    return (
      <div className="shrink-0 space-y-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <p className="text-center text-xs text-muted-foreground">
          {CHAT_THREAD_COPY.blockedComposer}
        </p>
        <div className="flex justify-center">
          <Button type="button" variant="outline" onClick={onUnblock} className="h-11 px-6">
            {CHAT_THREAD_COPY.unblock}
          </Button>
        </div>
      </div>
    );
  }

  if (state === 'closed' && thread.kind === 'direct' && counterpart) {
    return (
      <div className="shrink-0 space-y-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <p className="text-center text-xs text-muted-foreground">
          {thread.status === 'declined'
            ? CHAT_THREAD_COPY.closedDeclined
            : CHAT_THREAD_COPY.closedArchived}
        </p>
        <div className="flex justify-center">
          <HeroCtaButton type="button" onClick={onRequest} className="h-11 px-6 text-sm">
            {CHAT_THREAD_COPY.newRequest}
          </HeroCtaButton>
        </div>
      </div>
    );
  }

  return (
    <p className="shrink-0 border-t border-border/40 px-4 py-3 text-center text-xs font-medium text-muted-foreground">
      {thread.status === 'declined'
        ? CHAT_THREAD_COPY.declinedComposer
        : CHAT_THREAD_COPY.notMember}
    </p>
  );
}
