'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';

import {
  createAssistantChat,
  getChatAssistant,
  getChatStoredFileUrl,
  getTeamSpecialists,
  startChatAgentTurn,
  startSpecialistThread,
} from '@/frontend/api/chats';
import { getAssistantIdentity } from '@/frontend/api/assistant-identity';
import { ApiError } from '@/frontend/transport/http';
import {
  isOfflineAttachmentError,
  removeChatAttachmentObjects,
  uploadChatAttachment,
} from '@/frontend/transport/supabase/chat-attachments';
import { useSession } from '@/frontend/state/session-provider';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { isOnlineNow, useOnlineStatus } from '@/frontend/state/use-online-status';
import { createPendingTurn, type PendingTurn } from '@/frontend/state/chats/pending-turn';
import { previewOutgoingMessage } from '@/frontend/api/chats/optimistic-preview';
import { PendingMessageRow } from '@/frontend/ui/chats/pending-message-row';
import { useComposerDraft } from '@/frontend/state/use-composer-draft';
import { assistantDraftKey } from '@/frontend/api/drafts/local-store';
import { CHAT_DRAFT_REMOTE } from '@/frontend/api/chats/drafts';
import { useBackAction } from '@/frontend/ui/navbar/use-back';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import { ChatFrame } from '@/frontend/ui/chats/chat-frame';
import { AssistantComposer } from '@/frontend/ui/chats/chat-assistant-composer';
import { ATTACHMENT_REFUSALS } from '@/frontend/ui/chats/attachment-quota';
import { FIRST_SCREEN_QUOTA } from '@/frontend/ui/chats/first-screen-quota';
import { LastSeenLine } from '@/frontend/ui/chats/last-seen';
import { assistantOnlineLabels } from '@/frontend/ui/chats/last-seen-labels';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import { CHAT_THREAD_COPY } from '@/frontend/ui/chats/chat-thread-copy';
import {
  hasNativeFileViewer,
  tryOpenInNativeViewer,
} from '@/frontend/shared/file-viewer/native-viewer-door';
import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import type {
  ChatAgentAllowance,
  ChatAttachment,
  ChatAttachmentInput,
  ChatLocationInput,
} from '@/shared/contracts/chat';
import { ASSISTANT_DEFAULT_VOICE } from '@/shared/contracts/assistant-identity-constants';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';

import { AssistantOrb } from './assistant-orb';
import { ASSISTANT_HOME_COPY } from './assistant-home-copy';
import { assistantNameIn } from './assistant-name';
import { ASSISTANT_PANEL_COPY } from './assistant-panel-copy';

/** A fresh array for a draft with no files, so the render does not allocate one per tick. */
const NO_UPLOADED: ChatAttachmentInput[] = [];

const FileViewer = dynamic(
  () => import('@/frontend/ui/viewer/file-viewer').then((module) => module.FileViewer),
  { ssr: false }
);

/**
 * The empty chat a «محادثة جديدة» button opens. Words are written on the first
 * keystroke; the first *file* mints the conversation and uploads into it, so a
 * staged file also reaches the member's other devices (#2420). The first send
 * reuses that thread, starts the turn, and hands over to the full thread
 * (ADR-0113's amendment, ADR-0242's amendment).
 *
 * The frame, header and composer row are the thread's own, so the draft reads as
 * the same screen one state earlier instead of a smaller cousin of it. The
 * composer takes files and voice before the conversation exists — the thread's
 * bucket policy reads the conversation id from the upload path, so the row is
 * minted first and stays invisible to both lists until its first message lands.
 */
export function AssistantDraftView({ specialistKey }: { specialistKey: string | null }) {
  const router = useRouter();
  const { user, isLoading: sessionLoading, assistantName, assistantVoice } = useSession();
  const { identity } = useLocalIdentity();
  const goBack = useBackAction('/chats');
  /** The first message survives a reload; the first send clears it. */
  const composerDraft = useComposerDraft(assistantDraftKey(specialistKey), {
    remote: CHAT_DRAFT_REMOTE,
  });
  const draft = composerDraft.value;
  const setDraft = composerDraft.setValue;
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** The first turn painted before its hidden thread exists. */
  const [draftPending, setDraftPending] = useState<PendingTurn | null>(null);
  const draftPreviewsRef = useRef<Record<string, string>>({});
  /** Pending first-message attachment id -> the draft-restored file it came from. */
  const draftUploadSourcesRef = useRef<Record<string, ChatAttachmentInput>>({});
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const draftResumeRef = useRef<{
    body: string;
    files: File[];
    fresh: File[];
    held: ChatAttachmentInput[];
    location?: ChatLocationInput;
  } | null>(null);
  const online = useOnlineStatus();
  const [available, setAvailable] = useState(true);
  const [allowance, setAllowance] = useState<ChatAgentAllowance | null>(null);
  const [specialistIdentity, setSpecialistIdentity] = useState<AssistantIdentity | null>(null);
  const [catalogueName, setCatalogueName] = useState<string | null>(null);

  /** The files the draft already holds on the server, restored on this device. */
  const uploaded = composerDraft.attachments ?? NO_UPLOADED;
  const uploadedRef = useRef<ChatAttachmentInput[]>(uploaded);
  uploadedRef.current = uploaded;
  /** The hidden thread this draft writes to, minted by its first file (#2420). */
  const threadRef = useRef<string | null>(null);
  /** One mint in flight, so two files picked together share one thread. */
  const mintingRef = useRef<Promise<string | null> | null>(null);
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

  // The draft was read on this device, or another page minted its thread.
  useEffect(() => {
    if (composerDraft.conversationId && !threadRef.current) {
      threadRef.current = composerDraft.conversationId;
    }
  }, [composerDraft.conversationId]);

  /** The guest's way back must carry the specialist they picked with it. */
  const draftHref = specialistKey
    ? `/chats/new?specialist=${encodeURIComponent(specialistKey)}`
    : '/chats/new';

  useEffect(
    () => () => {
      for (const url of Object.values(draftPreviewsRef.current)) URL.revokeObjectURL(url);
    },
    []
  );

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void getChatAssistant({ opening: true })
      .then((state) => {
        if (!alive) return;
        setAvailable(state.available);
        setAllowance(state.allowance);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        if (!isOnlineNow() || (error instanceof ApiError && error.isNetworkError)) {
          setFailure(null);
          return;
        }
        setFailure(ASSISTANT_PANEL_COPY.failed);
      });
    return () => {
      alive = false;
    };
  }, [user, online]);

  // The draft's name and voice are that specialist's own: its saved row when
  // there is one, and the catalogue name or the deployment default for its
  // voice when there is not. It never falls back to the general assistant's
  // «نور», which the identity read answers for a key with no row (ADR-0229's
  // 2026-12-10 amendment).
  useEffect(() => {
    if (!user || !specialistKey) return;
    let alive = true;
    void Promise.all([
      getAssistantIdentity(specialistKey).catch(() => null),
      getTeamSpecialists().catch(() => null),
    ]).then(([identityResult, catalogue]) => {
      if (!alive) return;
      if (identityResult?.success && identityResult.identity) {
        setSpecialistIdentity(identityResult.identity);
      }
      const entry = catalogue?.find((item) => item.key === specialistKey);
      if (entry) setCatalogueName(entry.nameAr);
    });
    return () => {
      alive = false;
    };
  }, [user, specialistKey]);

  /**
   * The hidden thread this draft writes to, minted once. The upload path reads
   * the thread from its first folder, and both list reads ignore a thread with
   * no visible message, so the row is safe to mint before the first send.
   */
  function ensureThread(): Promise<string | null> {
    if (threadRef.current) return Promise.resolve(threadRef.current);
    if (!mintingRef.current) {
      mintingRef.current = (
        specialistKey ? startSpecialistThread(specialistKey) : createAssistantChat()
      )
        .then((started) => {
          const conversationId = started.conversationId ?? null;
          if (!conversationId) {
            if (isOnlineNow()) setFailure(started.error ?? ASSISTANT_PANEL_COPY.failed);
            return null;
          }
          threadRef.current = conversationId;
          return conversationId;
        })
        .catch(() => {
          if (isOnlineNow()) setFailure(ASSISTANT_PANEL_COPY.failed);
          return null;
        })
        .finally(() => {
          mintingRef.current = null;
        });
    }
    return mintingRef.current;
  }

  /**
   * A pick uploads into the draft at once: the first one mints the thread, the
   * file joins the server row, and the other device restores both (#2420). A
   * refusal keeps the tile on this device so the send can still try.
   */
  async function stagePicked(picked: File[]) {
    if (picked.length === 0) return;
    const conversationId = await ensureThread();
    if (!conversationId) return;

    const generation = sentRef.current;
    const saved: ChatAttachmentInput[] = [];
    const savedFiles: File[] = [];
    let failure: string | null = null;

    for (const file of picked) {
      try {
        const attachment = await uploadChatAttachment(conversationId, file);
        // The member removed the tile while its bytes were on the wire.
        if (removedFilesRef.current.delete(file)) {
          await removeChatAttachmentObjects([attachment.storagePath]);
          continue;
        }
        saved.push(attachment);
        savedFiles.push(file);
      } catch (error) {
        // A pick made offline stays on this device and uploads on the send;
        // only a real refusal earns the warning banner.
        if (!isOfflineAttachmentError(error)) {
          failure = error instanceof Error ? error.message : CHAT_THREAD_COPY.sendFailed;
        }
      }
    }

    if (saved.length === 0) {
      if (failure) setFailure(failure);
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
      const base = uploadedRef.current;
      await composerDraft.setAttachments([...base, ...saved], undefined, conversationId);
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
      failure = error instanceof Error ? error.message : ATTACHMENT_REFUSALS.total;
    }

    if (failure) setFailure(failure);
  }

  /** Take a restored file off the draft and out of the bucket. */
  async function removeUploaded(index: number) {
    const target = restoredUploaded[index];
    if (!target) return;

    try {
      await composerDraft.setAttachments(
        uploadedRef.current.filter((candidate) => candidate !== target)
      );
      await removeChatAttachmentObjects([target.storagePath]);
      setFailure(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : ATTACHMENT_REFUSALS.total);
    }
  }

  /** A local pick left the row; only its own upload leaves the draft. */
  function removeFile(file: File) {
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
        setFailure(error instanceof Error ? error.message : ATTACHMENT_REFUSALS.total)
      );
  }

  function previewTitle(): string {
    return specialistKey
      ? (specialistIdentity?.customName ?? catalogueName ?? specialistKey)
      : assistantName;
  }

  function paintPreviews(
    pending: PendingTurn,
    files: File[],
    uploadedCount: number,
    restored: ChatAttachmentInput[] = []
  ) {
    draftUploadSourcesRef.current = {};
    restored.forEach((attachment, index) => {
      const pendingAttachment = pending.message.attachments[index];
      if (pendingAttachment) draftUploadSourcesRef.current[pendingAttachment.id] = attachment;
    });
    for (const [index, attachment] of pending.message.attachments.entries()) {
      if (index < uploadedCount) continue;
      const file = files[index - uploadedCount];
      if (file && typeof URL.createObjectURL === 'function') {
        draftPreviewsRef.current[attachment.id] = URL.createObjectURL(file);
      }
    }
  }

  function sendDraft(
    body: string,
    files: File[],
    fresh: File[],
    held: ChatAttachmentInput[],
    restored: ChatAttachmentInput[],
    location?: ChatLocationInput
  ) {
    const pending = createPendingTurn(threadRef.current ?? '', body, files, restored, location);
    paintPreviews(pending, files, restored.length, restored);
    draftResumeRef.current = {
      body,
      files,
      fresh,
      held,
      ...(location ? { location } : {}),
    };
    setDraftPending(pending);
    setFailure(null);
    setSending(true);
    void composerDraft.clear();

    const generation = sentRef.current;
    void (async () => {
      try {
        const conversationId = await ensureThread();
        if (!conversationId) {
          setDraftPending((current) => (current ? { ...current, status: 'failed' } : current));
          return;
        }
        const ready = { ...pending.message, conversationId };
        setDraftPending((current) =>
          current ? { ...current, message: { ...current.message, conversationId } } : current
        );
        void previewOutgoingMessage(identity, conversationId, ready, {
          title: previewTitle(),
          specialistKey,
        });

        const upload = fresh.filter((file) => !localUploadsRef.current.has(file));
        const uploadedNow = await Promise.all(
          upload.map((file) => uploadChatAttachment(conversationId, file))
        );
        if (generation !== sentRef.current) {
          await removeChatAttachmentObjects(
            uploadedNow.map((attachment) => attachment.storagePath)
          );
          return;
        }
        const mappedNow = files
          .map((file) => localUploadsRef.current.get(file))
          .filter((attachment): attachment is ChatAttachmentInput => Boolean(attachment));
        const sentAttachments = [...held, ...mappedNow, ...uploadedNow].filter(
          (attachment, index, all) =>
            all.findIndex((candidate) => candidate.storagePath === attachment.storagePath) === index
        );

        if (location) {
          await startChatAgentTurn(conversationId, body, [], undefined, undefined, location);
        } else {
          await startChatAgentTurn(conversationId, body, sentAttachments);
        }
        sentRef.current += 1;
        localUploadsRef.current.clear();
        draftResumeRef.current = null;
        setDraftPending(null);
        void composerDraft.clear();
        router.replace(`/chats/${conversationId}`);
      } catch (error) {
        setFailure(
          error instanceof Error && error.message ? error.message : ASSISTANT_PANEL_COPY.failed
        );
        setDraftPending((current) => (current ? { ...current, status: 'failed' } : current));
      } finally {
        setSending(false);
      }
    })();
  }

  function ask(body: string, files: File[]) {
    if (sending) return;
    const question = body.trim();
    const held = uploadedRef.current;
    if (!question && files.length === 0 && held.length === 0) return;
    const mapped = new Set(localUploadsRef.current.values());
    const restored = held.filter((attachment) => !mapped.has(attachment));
    const fresh = files.filter((file) => !localUploadsRef.current.has(file));
    sendDraft(question, files, fresh, held, restored);
  }

  function retryDraft() {
    const saved = draftResumeRef.current;
    if (!saved || sending) return;
    const mapped = new Set(localUploadsRef.current.values());
    const restored = saved.held.filter((attachment) => !mapped.has(attachment));
    sendDraft(saved.body, saved.files, saved.fresh, saved.held, restored, saved.location);
  }

  /** A shared point paints at once, mints the hidden thread and opens the thread. */
  function sendLocation(location: ChatLocationInput) {
    if (sending) return false;
    sendDraft('', [], [], [], [], location);
    return true;
  }

  const pendingViewerItems = useMemo<FileViewerItem[]>(() => {
    const message = draftPending?.message;
    if (!message) return [];
    return message.attachments.map((attachment) => ({
      id: attachment.id,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      byteSize: attachment.byteSize,
      conversationId: message.conversationId || threadRef.current || '',
      messageId: message.id,
      createdAt: message.createdAt,
      ...(attachment.width ? { width: attachment.width } : {}),
      ...(attachment.height ? { height: attachment.height } : {}),
      resolveUrl: async () => {
        const preview = draftPreviewsRef.current[attachment.id];
        if (preview) return preview;
        const source = draftUploadSourcesRef.current[attachment.id];
        return source ? getChatStoredFileUrl(source.storagePath, source.fileName) : null;
      },
    }));
  }, [draftPending]);

  function openPendingAttachment(attachment: ChatAttachment) {
    const index = pendingViewerItems.findIndex((item) => item.id === attachment.id);
    if (index < 0) return;
    const item = pendingViewerItems[index]!;
    if (!hasNativeFileViewer()) {
      setViewerIndex(index);
      return;
    }
    void tryOpenInNativeViewer(item).then((opened) => {
      if (!opened) setViewerIndex(index);
    });
  }

  if (sessionLoading) {
    return <div className="p-6 text-sm text-muted-foreground">{ASSISTANT_HOME_COPY.loading}</div>;
  }

  if (!user) {
    return (
      <LockedCard
        title={ASSISTANT_HOME_COPY.guestTitle}
        body={ASSISTANT_HOME_COPY.guestBody}
        href={`/auth/login?redirect=${encodeURIComponent(draftHref)}`}
        ctaLabel={ASSISTANT_HOME_COPY.signIn}
      />
    );
  }

  // A specialist draft is named by that specialist, not by the general
  // assistant: its saved name, then the catalogue's, and only a failed read
  // leaves the key.
  const label = specialistKey
    ? (specialistIdentity?.customName ?? catalogueName ?? specialistKey)
    : assistantName;
  // The line follows the assistant whose draft this is (ADR-0228 decision 5):
  // a specialist with no saved row speaks in the deployment default.
  const voice = specialistKey
    ? (specialistIdentity?.voice ?? ASSISTANT_DEFAULT_VOICE)
    : assistantVoice;
  /** The same door the accepted thread's header draws (ADR-0224). */
  const headingHref = specialistKey
    ? `/assistant?specialist=${encodeURIComponent(specialistKey)}`
    : '/assistant';

  return (
    <>
      <ChatFrame
        header={
          <header className="flex shrink-0 items-center gap-3 border-b border-border/40 bg-card px-3 py-3">
            <button
              type="button"
              onClick={goBack}
              aria-label={CHAT_THREAD_COPY.backToChats}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
            >
              <ArrowRight className="size-5" aria-hidden="true" />
            </button>

            <Link
              href={headingHref}
              aria-label={assistantNameIn(
                specialistKey ? ASSISTANT_HOME_COPY.openSpecialist : ASSISTANT_HOME_COPY.openPage,
                label
              )}
              className="-mx-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-1 transition-safe hover:bg-muted/40 focus-ring"
            >
              {specialistKey ? (
                <SpecialistMark variant={1} name={label} className="size-9" online />
              ) : (
                <AssistantOrb className="size-9" online />
              )}
              <div className="min-w-0 flex-1 text-start">
                <p className="truncate text-sm font-bold text-foreground">{label}</p>
                {/* One slot, two lines: the avatar fixes the height, as in the
                  accepted thread's header (ADR-0212, ADR-0242). */}
                <LastSeenLine
                  labels={assistantOnlineLabels(voice)}
                  alwaysOnline
                  className="text-xs"
                />
              </div>
            </Link>
          </header>
        }
        footer={
          <AssistantComposer
            assistant={{
              available,
              allowance,
              error: null,
              isStreaming: false,
              stop: () => undefined,
            }}
            quota={FIRST_SCREEN_QUOTA}
            draft={draft}
            onDraft={setDraft}
            onAsk={(body, files) => void ask(body, files)}
            uploaded={restoredUploaded}
            onRemoveUploaded={(index) => void removeUploaded(index)}
            onFileRemoved={removeFile}
            onStageFiles={(files) => void stagePicked(files)}
            onSendLocation={sendLocation}
            resolveConversationId={ensureThread}
            placeholder={ASSISTANT_PANEL_COPY.placeholder}
            sendLabel={ASSISTANT_PANEL_COPY.send}
            stopLabel={ASSISTANT_PANEL_COPY.stop}
            disabled={sending}
          />
        }
      >
        <div className="dialog-scrollbar-touch-none flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {failure && !draftPending && (
            <p
              role="alert"
              className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {failure}
            </p>
          )}
          {draftPending ? (
            <PendingMessageRow
              message={draftPending.message}
              status={
                draftPending.status === 'failed' ? { status: 'failed' } : { status: 'queued' }
              }
              error={failure}
              onRetry={retryDraft}
              previewUrls={draftPreviewsRef.current}
              onOpenAttachment={openPendingAttachment}
            />
          ) : null}
          {!available ? (
            <p role="status" className="text-center text-xs text-muted-foreground">
              {ASSISTANT_PANEL_COPY.unavailable}
            </p>
          ) : null}
        </div>
      </ChatFrame>
      {viewerIndex !== null && pendingViewerItems.length > 0 && (
        <FileViewer
          open
          onOpenChange={(next) => {
            if (!next) setViewerIndex(null);
          }}
          items={pendingViewerItems}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
        />
      )}
    </>
  );
}
