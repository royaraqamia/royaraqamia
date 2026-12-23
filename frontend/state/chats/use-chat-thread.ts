'use client';

import { CHAT_MESSAGE_PAGE_SIZE } from '@/shared/contracts/chat-constants';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from 'react';

import {
  confirmChatAgentAction,
  deleteChatMessage,
  editChatMessage,
  getChatAttachmentQuota,
  getChatAttachmentUrl,
  getChatMediaDownloadUrl,
  getChatMessages,
  getChatThread,
  inviteChatMembers,
  markChatRead,
  rejectChatAgentAction,
  requestChatThread,
  respondToChat,
  sendChatMessage,
  subscribeToChatConversation,
  subscribeToChatRoster,
  subscribeToChatThread,
  unblockChatUser,
  withdrawChatRequest,
} from '@/frontend/api/chats';
import { CHAT_REALTIME_DEBOUNCE_MS, trailingDebounce } from '@/frontend/shared/trailing-debounce';
import { touchLastSeen } from '@/frontend/api/presence';
import { getAgentToolGrants, grantAgentTool } from '@/frontend/api/agent-tool-grants';
import { clearAssistantTurn } from '@/frontend/state/chats/assistant-turn';
import {
  removeChatAttachmentObjects,
  uploadChatAttachment,
} from '@/frontend/transport/supabase/chat-attachments';
import {
  ChatsLocalStore,
  localAttachmentMediaKey,
  type ChatMessageState,
  type QueuedAttachmentInput,
} from '@/frontend/api/chats/local-store';
import { createChatHttpSyncTransport } from '@/frontend/api/chats/sync-transport';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import { withoutLivePhase } from './live-phase';
import { chatMediaLocation } from '@/shared/contracts/chat-media-constants';
import {
  attachmentMediaKey,
  cacheGeneratedMedia,
  generatedMediaKey,
  prefetchChatAttachments,
} from '@/frontend/api/chats/media-cache';
import {
  attachmentMediaSession,
  clearAttachmentMediaSession,
} from '@/frontend/api/chats/attachment-media-session';
import { ChatsSyncEngine } from '@/frontend/api/chats/sync-engine';
import { flushOutbox } from '@/frontend/shared/local-store/background-sync';
import { identityUserId } from '@/frontend/shared/local-store/identity';
import { useSnapshot, useSnapshotRecorder } from '@/frontend/shared/local-store/snapshot';
import type { SyncEngine } from '@/frontend/shared/local-store/sync-engine';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { logger } from '@/frontend/shared/logger';
import { requestPersistentStorageOnce } from '@/frontend/shared/persistent-storage';
import { ApiError } from '@/frontend/transport/http';
import type {
  ChatAttachment,
  ChatAttachmentInput,
  ChatAttachmentQuota,
  ChatConversationSummary,
  ChatLocationInput,
  ChatMessage,
  ChatThread,
} from '@/shared/contracts/chat';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import { chatThreadInitialState, chatThreadReducer } from './use-chat-thread.reducer';

/**
 * A refused write is a sentence, not an unhandled rejection: the buttons that
 * call these answer a click, and a click that silently does nothing reads as a
 * broken screen.
 */
function failureOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Runs unasked work when the browser has nothing better to do (#2302). The
 * prefetch is a cache fill for files nobody has opened yet; it must not compete
 * with the pictures the reader is looking at. A browser without
 * `requestIdleCallback` waits a beat instead.
 */
function scheduleIdle(run: () => void): void {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => run(), { timeout: 3_000 });
    return;
  }
  setTimeout(run, 1_500);
}

/** The newest line as the Chats list row draws it. */
function summaryLastMessageOf(
  message: ChatMessage
): NonNullable<ChatConversationSummary['lastMessage']> {
  const attachments = message.attachments ?? [];
  return {
    body: message.body ?? null,
    senderKind: message.senderKind,
    createdAt: message.createdAt,
    hasAttachments: attachments.length > 0,
    attachmentMimeTypes: attachments.map((attachment) => attachment.mimeType),
    hasLocation: Boolean(message.location),
    hasVisual: Boolean(message.visual || message.hasVisual),
  };
}

/** One thread header as the list summary it also is, with its newest line. */
function summaryOfThread(thread: ChatThread, message: ChatMessage): ChatConversationSummary {
  return {
    ...thread,
    lastMessage: summaryLastMessageOf(message),
    lastMessageAt: message.createdAt,
  };
}

function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface ChatThreadState {
  thread: ChatThread | null;
  messages: ChatMessage[];
  /** The assistant's proposals, drawn under the lines they belong to (#818). */
  actions: ChatAgentAction[];
  isLoading: boolean;
  isSending: boolean;
  error: string | null;
  /** Whether the last read failed, so the screen can say so rather than "missing". */
  readFailed: boolean;
  hasOlder: boolean;
  /**
   * The lines the device is still holding for the server (#1033), keyed by the
   * writer's own id: a clock while queued, a warning once the server refused.
   */
  pending: Record<string, ChatMessageState>;
  /**
   * The composer's meters (#2325). Read when the screen that stages a file asks
   * for them, not with the header: an open that sends no file pays nothing.
   * `null` until asked, or when that read failed.
   */
  quota: ChatAttachmentQuota | null;
  /** Ask for the meters; resolves with the server's answer, or `null`. */
  loadQuota: () => Promise<ChatAttachmentQuota | null>;
  refresh: () => Promise<void>;
  loadOlder: () => Promise<void>;
  /**
   * `files` are bytes staged for this line; `uploadedFiles` names the draft
   * objects some of them were already uploaded as (#2419), and `attachments`
   * are objects this device holds no bytes for (another device's draft).
   */
  send: (
    body: string,
    files?: File[],
    attachments?: ChatAttachmentInput[],
    uploadedFiles?: ReadonlyMap<File, ChatAttachmentInput>
  ) => Promise<boolean>;
  /** Shares the member's point; online only, because a pin expires (ADR-0267). */
  sendLocation: (location: ChatLocationInput) => Promise<boolean>;
  /** Re-arms every refused line and flushes again. */
  retrySend: () => void;
  /** Where a chip opens from: the bytes on the device, or a signed URL. */
  attachmentUrl: (
    attachment: ChatAttachment,
    options?: { download?: boolean }
  ) => Promise<string | null>;
  /** Generated media from the private media store, else the route (then cached). */
  mediaUrl: (media: ChatMedia) => Promise<string | null>;
  /** The explicit attachment-disposition URL for a generated media download. */
  mediaDownloadUrl: (media: ChatMedia) => Promise<string | null>;
  edit: (messageId: string, body: string) => Promise<boolean>;
  /** The tombstone's refusal sentence, or `null` once the message is gone. */
  remove: (messageId: string) => Promise<string | null>;
  /** Answer a request, withdraw one, ask again, or lift a block. `null` = done. */
  respond: (answer: 'accept' | 'decline') => Promise<string | null>;
  withdraw: () => Promise<string | null>;
  request: () => Promise<string | null>;
  unblock: (peerId: string) => Promise<string | null>;
  /** Invite members into a group: the refusal sentence, or `null` when invited. */
  invite: (memberIds: string[]) => Promise<string | null>;
  /**
   * Confirm or decline a proposal. The row comes back as it now stands — a
   * refusal is a `failed` row with its reason, not a thrown error (#818).
   */
  resolveAction: (actionId: string, answer: 'confirm' | 'reject') => Promise<string | null>;
  /**
   * The tier-1 tools this member may grant, and the ones already granted
   * (ADR-0180, decision 2). Empty for a conversation that is not the assistant's.
   */
  grantableTools: ReadonlySet<string>;
  grantedTools: ReadonlySet<string>;
  /** Grant a tool from its applied card; `null` when done, else the refusal. */
  grantTool: (toolId: string) => Promise<string | null>;
}

/**
 * The last thread this identity painted (#1033's first-frame copy).
 *
 * One entry, not one per conversation: `localStorage` is the synchronous read
 * the first paint needs, and a per-thread key would grow with every conversation
 * a member ever opens. The payload names its conversation, so a different thread
 * is never painted from it — the store's own read still answers that one.
 */
export const CHAT_THREAD_SNAPSHOT_ROUTE = 'chats/thread';

export interface ChatThreadSnapshot {
  conversationId: string;
  thread: ChatThread | null;
  messages: ChatMessage[];
  actions: ChatAgentAction[];
  /** The next older page, so scroll-back is armed on the first frame too. */
  cursor: string | null;
}

/**
 * The byte budget's second pass over a thread: keep the newest lines, because
 * the thread is read from the bottom. A header with no lines is still worth
 * keeping; a snapshot that cannot hold even that is dropped.
 */
function trimChatThread(data: ChatThreadSnapshot): ChatThreadSnapshot | null {
  if (data.messages.length === 0) return null;
  if (data.messages.length === 1) return { ...data, messages: [] };

  return {
    ...data,
    messages: data.messages.slice(-Math.ceil(data.messages.length / 2)),
  };
}

/**
 * One open thread: its header, its first page and the writes it owns.
 *
 * The read watermark is stamped on open, on a new line that arrives while the
 * thread is on screen, and when the window regains focus — never from a tab the
 * reader is not looking at, which is what keeps the list's badge honest (#816).
 *
 * `active` is the one difference between the two surfaces that read a
 * conversation (#1562): a route is always active, and the floating assistant
 * panel is active only while it is open. **Mount is not activity** — an inactive
 * conversation keeps the rows it last painted in memory and opens no Local
 * Store, subscribes to nothing and asks the server nothing, which is what makes
 * it safe for the launcher to keep the panel mounted across closes (ADR-0150).
 */
export function useChatThread(
  conversationId: string,
  { active = true, pinned }: { active?: boolean; pinned?: RefObject<boolean> } = {}
): ChatThreadState {
  const [state, dispatch] = useReducer(chatThreadReducer, undefined, chatThreadInitialState);
  const { thread, messages, actions, cursor, isLoading, isSending, error, readFailed } = state;
  const { identity } = useLocalIdentity();
  // The last thread this identity painted, read synchronously in render. It is
  // the same conversation or it is nothing: a row from another thread is never
  // allowed to stand in for this one.
  const snapshot = useSnapshot<ChatThreadSnapshot>(identity, CHAT_THREAD_SNAPSHOT_ROUTE);
  const restored =
    snapshot?.conversationId === conversationId
      ? {
          ...snapshot,
          thread: snapshot.thread ? withoutLivePhase(snapshot.thread) : null,
        }
      : null;
  const storeRef = useRef<ChatsLocalStore | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);
  /** One media session per identity, shared with the rows through their provider. */
  const mediaSession = useMemo(() => attachmentMediaSession(identity), [identity]);
  /**
   * A store open is a gate the rows wait on before asking for a URL: a row
   * painted from the snapshot mounts while the Local Store is still opening,
   * and resolving it early would miss the device's cached bytes and mint a
   * request instead.
   */
  const storeGateRef = useRef<{
    key: string;
    promise: Promise<ChatsLocalStore | null>;
    settle: (store: ChatsLocalStore | null) => void;
    settled: boolean;
  } | null>(null);
  const storeGateFor = useCallback((key: string) => {
    if (storeGateRef.current?.key === key) return storeGateRef.current;
    let resolve!: (store: ChatsLocalStore | null) => void;
    const promise = new Promise<ChatsLocalStore | null>((settle) => {
      resolve = settle;
    });
    const gate = {
      key,
      promise,
      settled: false,
      settle: (store: ChatsLocalStore | null) => {
        if (gate.settled) return;
        gate.settled = true;
        resolve(store);
      },
    };
    storeGateRef.current = gate;
    return gate;
  }, []);
  const storeGateKey = `${identity}\u0000${conversationId}`;
  const [pending, setPending] = useState<Record<string, ChatMessageState>>({});
  /**
   * The composer's meters, read on demand (#2325). The header no longer carries
   * them, so this is the one read a screen that stages a file pays for — and a
   * screen that only reads pays nothing.
   */
  const [quota, setQuota] = useState<ChatAttachmentQuota | null>(null);
  /** The read already in flight, so two staging paths cannot ask twice. */
  const quotaRequestRef = useRef<Promise<ChatAttachmentQuota | null> | null>(null);
  /**
   * The assistant's per-tool trust for this thread (ADR-0180, decision 2). The
   * server answers both sets, so the card never has to guess a tier: a tool the
   * member may grant, and a tool they already did.
   */
  const [grantableTools, setGrantableTools] = useState<ReadonlySet<string>>(() => new Set());
  const [grantedTools, setGrantedTools] = useState<ReadonlySet<string>>(() => new Set());
  /** The newest line the screen holds, stamped or not. */
  const newestRef = useRef<string | null>(null);
  /** The newest line this tab has actually shown the reader. */
  const markedRef = useRef<string | null>(null);
  /** One Wi-Fi prefetch per open, not one per revalidation. */
  const prefetchedRef = useRef(false);
  /** A press is in flight before React has re-rendered the disabled composer. */
  const sendingRef = useRef(false);
  /** A shared point painted before the server answers; its retry keeps the same line. */
  const locationEntriesRef = useRef(
    new Map<string, { message: ChatMessage; location: ChatLocationInput }>()
  );
  const locationInFlightRef = useRef(new Set<string>());

  /**
   * A different identity gets a different media session: the previous account's
   * object URLs are revoked as soon as the local identity moves.
   */
  const previousIdentityRef = useRef(identity);
  useEffect(() => {
    const previous = previousIdentityRef.current;
    if (previous === identity) return;
    previousIdentityRef.current = identity;
    clearAttachmentMediaSession(previous);
  }, [identity]);

  /**
   * A different conversation is a different set of meters, so the previous
   * thread's numbers are never painted against this one's composer.
   */
  useEffect(() => {
    setQuota(null);
    quotaRequestRef.current = null;
  }, [conversationId]);

  /**
   * The composer's meters (#2325). One request per conversation at a time, and a
   * failed read leaves the composer on the deployment's ceiling rather than
   * blocking a pick: the server still refuses a file over the real limit.
   */
  const loadQuota = useCallback(async (): Promise<ChatAttachmentQuota | null> => {
    if (!conversationId) return null;
    if (quotaRequestRef.current) return quotaRequestRef.current;

    const reading = getChatAttachmentQuota(conversationId)
      .then((next) => {
        if (next) setQuota(next);
        return next;
      })
      .catch(() => null)
      .finally(() => {
        quotaRequestRef.current = null;
      });

    quotaRequestRef.current = reading;
    return reading;
  }, [conversationId]);

  /**
   * Signs the page's files in one request (#2302), so a thread with ten
   * pictures opens one URL request instead of ten. Only the ids the page holds
   * and no fresh entry covers are named, which keeps a revalidation from
   * re-signing what is already known.
   *
   * A failure is not the thread's failure: `attachmentUrl` still falls back to
   * the single read when a picture mounts.
   */
  const warmAttachmentUrls = useCallback(
    async (rows: readonly ChatMessage[]) => {
      await mediaSession.warm(
        conversationId,
        rows.flatMap((row) => row.attachments ?? [])
      );
    },
    [conversationId, mediaSession]
  );

  /**
   * A hidden tab has shown nobody anything, so it stamps nothing: the watermark
   * is what the reader has seen, not what the browser happened to fetch.
   */
  const markSeen = useCallback(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    const newest = newestRef.current;
    if (!newest || newest === markedRef.current) return;

    markedRef.current = newest;
    void markChatRead(conversationId);
  }, [conversationId]);

  const refresh = useCallback(async () => {
    try {
      // One read, not two (#2264): the page carries the header, so a cold open
      // costs one request and one membership check instead of two of each. The
      // separate route is asked only when the answer carries no header field at
      // all — a page served by a build from before this field existed — which is
      // a deploy window, not the normal path.
      const page = await getChatMessages(conversationId, { withThread: true });
      const nextThread =
        page.thread === undefined ? await getChatThread(conversationId) : page.thread;

      // The device keeps what the server just answered (#1033): the header and
      // the newest page are written down before they are painted, so the next
      // entry into this thread — or the same one with no signal — draws them.
      const store = storeRef.current;
      if (store) {
        if (nextThread) await store.saveThread(nextThread);
        await store.saveMessages(conversationId, page.messages, { replace: true });
        if (nextThread) {
          const newest = page.messages[page.messages.length - 1];
          await store.saveSummary(newest ? summaryOfThread(nextThread, newest) : nextThread);
        }
      }

      // One request for every file the page names (#2302), before the rows
      // mount: a picture then reads its URL instead of asking for one.
      await warmAttachmentUrls(page.messages);

      if (store && nextThread && !prefetchedRef.current) {
        prefetchedRef.current = true;
        // Unasked traffic waits for idle: the files the reader is looking at
        // (the batch above) go first, and a prefetch never races them (#2302).
        scheduleIdle(() => {
          void prefetchChatAttachments(
            store,
            conversationId,
            page.messages,
            async (attachmentId) =>
              mediaSession.peek(attachmentId) ??
              (await getChatAttachmentUrl(conversationId, attachmentId))?.url ??
              null
          ).catch(() => undefined);
        });
      }

      dispatch({
        type: 'readSucceeded',
        thread: nextThread,
        messages: page.messages,
        actions: page.actions,
        cursor: page.nextCursor,
      });

      if (nextThread) {
        newestRef.current = page.messages[page.messages.length - 1]?.id ?? null;
        markSeen();
      }
    } catch {
      // With a cached thread on screen, an unreachable server leaves it there
      // (ADR-0031's face belongs to a thread there is nothing to draw).
      dispatch({ type: 'readFailed' });
    }
  }, [conversationId, markSeen, mediaSession, warmAttachmentUrls]);

  /**
   * The rows as drawn, so a live delta reads from what the member holds rather
   * than from a render a burst has not reached yet.
   */
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;

  /**
   * The live path (#2262): read only the lines newer than the newest one the
   * thread holds, instead of the header and the whole page again. A delta that
   * fills a page cannot be known to be complete, so it is answered as a page
   * read — one extra read in the rare burst past the page size, never a gap.
   */
  const refreshNewer = useCallback(async () => {
    const held = messagesRef.current;
    const newest = held[held.length - 1]?.createdAt;
    if (!newest) {
      await refresh();
      return;
    }

    try {
      const page = await getChatMessages(conversationId, { after: newest });
      if (page.messages.length >= CHAT_MESSAGE_PAGE_SIZE) {
        await refresh();
        return;
      }
      if (page.messages.length === 0 && page.actions.length === 0) return;

      // Appended, not replaced: this is a delta on top of the window the device
      // already holds (#1033).
      await storeRef.current?.saveMessages(conversationId, page.messages);
      dispatch({ type: 'messagesMerged', messages: page.messages, actions: page.actions });
      void warmAttachmentUrls(page.messages);

      const last = page.messages[page.messages.length - 1];
      if (last) {
        newestRef.current = last.id;
        markSeen();
        await storeRef.current?.previewMessage(conversationId, last);
      }
    } catch {
      // A lost hint costs the next one, never the paint.
    }
  }, [conversationId, markSeen, refresh, warmAttachmentUrls]);

  /**
   * A receipt is the peer's watermark moving, which is the header and not a
   * line (#816): the page is not read again for it (#2262).
   */
  const refreshHeader = useCallback(async () => {
    try {
      const nextThread = await getChatThread(conversationId);
      if (!nextThread) return;
      await storeRef.current?.saveThread(nextThread);
      dispatch({ type: 'threadUpdated', thread: nextThread });
    } catch {
      // The last header stays on screen; the next hint or focus retries.
    }
  }, [conversationId]);

  /**
   * One read per burst (ADR-0060, #2262): a run of inserts is one delta, a run
   * of edits one page, and a receipt one header. When a burst carries more than
   * one kind, the wider read answers all of them.
   */
  const pendingReadRef = useRef<'newer' | 'header' | 'full' | null>(null);
  const runPendingRead = useCallback(() => {
    const mode = pendingReadRef.current ?? 'full';
    pendingReadRef.current = null;
    if (mode === 'newer') void refreshNewer();
    else if (mode === 'header') void refreshHeader();
    else void refresh();
  }, [refresh, refreshNewer, refreshHeader]);

  const realtimeRead = useMemo(
    () =>
      trailingDebounce(runPendingRead, CHAT_REALTIME_DEBOUNCE_MS, {
        /**
         * A reader pinned to the newest line sees the first hint at once; the
         * rest of that burst still folds into one read.
         */
        leading: () => pinned?.current === true,
      }),
    [pinned, runPendingRead]
  );

  useEffect(() => () => realtimeRead.cancel(), [realtimeRead]);

  const queueRead = useCallback(
    (mode: 'newer' | 'header' | 'full') => {
      const pending = pendingReadRef.current;
      // A burst of one kind is that read; a burst that mixes kinds is the page,
      // which answers all of them in one request.
      pendingReadRef.current = pending === null || pending === mode ? mode : 'full';
      realtimeRead.schedule();
    },
    [realtimeRead]
  );

  /**
   * The assistant's trust lists, read from the server rather than inferred: the
   * grants service answers what may be granted (tier 1, seen, not granted) and
   * what already is. A card only offers «اسمح دائماً» for a tool in one of them.
   */
  const loadGrants = useCallback(async () => {
    try {
      const result = await getAgentToolGrants();
      if (!result.success) return;
      setGrantableTools(new Set((result.grantable ?? []).map((tool) => tool.toolId)));
      setGrantedTools(new Set((result.grants ?? []).map((row) => row.toolId)));
    } catch (error) {
      logger.warn('Assistant tool grants could not be read', { error: String(error) });
    }
  }, []);

  /**
   * Fetch the trust lists once the thread is known to be the assistant's, and
   * again after a confirm so a tool that just ran becomes grantable. A human
   * conversation never asks, and an inactive panel reads nothing.
   */
  useEffect(() => {
    if (!active || thread?.kind !== 'agent') return;
    void loadGrants();
  }, [active, thread?.kind, conversationId, loadGrants]);

  /**
   * Grant one tool from its own applied card. The server checks the tier and
   * "seen it run" again, so this is a request, not a decision; the live row it
   * answers is what the card repeats.
   */
  const grantTool = useCallback(async (toolId: string): Promise<string | null> => {
    try {
      const result = await grantAgentTool(toolId);
      if (!result.success) return result.error ?? '';

      setGrantedTools((previous) => new Set(previous).add(toolId));
      setGrantableTools((previous) => {
        if (!previous.has(toolId)) return previous;
        const next = new Set(previous);
        next.delete(toolId);
        return next;
      });
      return null;
    } catch (error) {
      return failureOf(error, '');
    }
  }, []);

  /**
   * The thread paints from the device first (#1033): the header and the newest
   * two hundred lines are read from `chats__<identity>` and drawn immediately,
   * then the network answer above replaces them.
   */
  useEffect(() => {
    // Closed is closed: no store, no paint, no request. The rows the last open
    // painted stay in the reducer until the conversation is active again.
    if (!active || !conversationId) return;

    let cancelled = false;
    let opened: ChatsLocalStore | null = null;
    prefetchedRef.current = false;
    const gate = storeGateFor(storeGateKey);

    ChatsLocalStore.open(identity)
      .then(async (store) => {
        opened = store;
        if (cancelled) {
          gate.settle(null);
          return store.close();
        }

        // The read is the paint; the thirty-day sweep is housekeeping. Running
        // the sweep first put a delete pass between the member and the lines
        // already on the device, so a cold entry paid for storage maintenance
        // before it could draw anything.
        const [cachedThread, cachedMessages] = await Promise.all([
          store.getThread(conversationId),
          store.getMessages(conversationId),
        ]);
        if (cancelled) {
          gate.settle(null);
          return store.close();
        }

        storeRef.current = store;
        void store.prune().catch((cause) => {
          logger.warn('Chat thread prune failed', { error: String(cause) });
        });
        // The cached rows are about to paint, so their files are signed before
        // any row resolves: one batch for this page, not one request per
        // picture racing the store open (#2302).
        if (cachedMessages.length > 0) void warmAttachmentUrls(cachedMessages);
        if (cachedThread || cachedMessages.length > 0) {
          dispatch({
            type: 'readSucceeded',
            thread: cachedThread,
            messages: cachedMessages,
            actions: [],
            // Older pages always come from the network.
            cursor: null,
          });
        }
        gate.settle(store);

        /**
         * The queue's view of this thread: the store's newest window (a landed
         * line's server row replaces the queued copy) and which client ids are
         * still owed to the server (#1033).
         */
        const repaint = async () => {
          const [rows, states] = await Promise.all([
            store.getMessages(conversationId),
            store.pendingStates(),
          ]);
          if (cancelled) return;
          dispatch({ type: 'messagesMerged', messages: rows });
          setPending(states);
        };

        engineRef.current = new ChatsSyncEngine({
          store,
          transport: createChatHttpSyncTransport(store, {
            // A queued line refused for the allowance is where the composer's
            // cached meters are refreshed (#2325).
            onQuotaRefusal: () => void loadQuota(),
          }),
          // A guest has no server rows to write to; the queue waits.
          isSignedIn: () => identityUserId(identity) !== null,
          onStatus: () => {
            void store.pendingStates().then((states) => {
              if (!cancelled) setPending(states);
            });
          },
        });
        engineRef.current.onSync(() => {
          void repaint();
        });

        store.subscribeWrites(() => {
          // A write is a flush trigger while online, so a line typed here
          // reaches the server promptly instead of waiting for a focus event.
          void repaint();
          flushOutbox(engineRef.current);
        });

        await repaint();
        if (cancelled) return store.close();
        void engineRef.current?.flush();

        await refresh();
      })
      .catch((cause) => {
        gate.settle(null);
        logger.error('Failed to open the Chats Local Store for a thread', {
          error: String(cause),
        });
        if (!cancelled) void refresh();
      });

    return () => {
      cancelled = true;
      gate.settle(null);
      if (storeGateRef.current === gate) storeGateRef.current = null;
      engineRef.current?.dispose();
      engineRef.current = null;
      opened?.close();
      storeRef.current = null;
    };
  }, [
    conversationId,
    identity,
    storeGateFor,
    storeGateKey,
    loadQuota,
    refresh,
    active,
    warmAttachmentUrls,
  ]);

  /**
   * Coming back to the tab is what stamps what arrived while it was in the
   * background — and it is also when the peer's «قُرئت» catches up.
   */
  useEffect(() => {
    if (!active) return;
    if (typeof document === 'undefined') return;

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      markSeen();
      // Returning to the app is when the thread catches up on answers and
      // phases that landed while its socket was asleep or the app was away.
      queueRead('full');
    };
    const onOnline = () => {
      markSeen();
      queueRead('full');
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onOnline);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [markSeen, queueRead, active]);

  useEffect(() => {
    if (!active) return;
    return subscribeToChatThread(conversationId, (change) => {
      // An insert can be read as a delta; an edit or a tombstone changes a line
      // already on screen, so the page is read again (#2262).
      queueRead(change === 'insert' ? 'newer' : 'full');
    });
  }, [conversationId, queueRead, active]);

  // A receipt is a peer's watermark moving, which is a roster write rather than
  // a message; without this the sender waits for the peer's next line to see it.
  useEffect(() => {
    if (!active) return;
    return subscribeToChatRoster(conversationId, () => queueRead('header'));
  }, [conversationId, queueRead, active]);

  // The server's projected live phase is on the conversation row; a change
  // re-reads the header so a reopened or other-device thread paints the same
  // real phase as the one that started the turn.
  useEffect(() => {
    if (!active) return;
    return subscribeToChatConversation(conversationId, () => queueRead('header'));
  }, [conversationId, queueRead, active]);

  const loadOlder = useCallback(async () => {
    if (!cursor) return;
    const page = await getChatMessages(conversationId, { before: cursor });
    await storeRef.current?.saveMessages(conversationId, page.messages);
    dispatch({
      type: 'olderLoaded',
      messages: page.messages,
      actions: page.actions,
      cursor: page.nextCursor,
    });
    // The older page is read, so its files are signed together too (#2302).
    void warmAttachmentUrls(page.messages);
  }, [conversationId, cursor, warmAttachmentUrls]);

  /**
   * Files go up first, then the message that describes them. A failed send
   * removes what it uploaded, so a refusal leaves no object behind; the daily
   * sweep is the backstop for the cases a browser cannot clean up.
   */
  const send = useCallback(
    async (
      body: string,
      files: File[] = [],
      attachments: ChatAttachmentInput[] = [],
      uploadedFiles?: ReadonlyMap<File, ChatAttachmentInput>
    ) => {
      const trimmed = body.trim();
      const store = storeRef.current;
      const senderId = identityUserId(identity);
      const uploadedPaths = new Set(
        files.map((file) => uploadedFiles?.get(file)?.storagePath).filter(Boolean)
      );
      const queued: QueuedAttachmentInput[] = [
        ...files.map((file) => {
          const uploaded = uploadedFiles?.get(file);
          return {
            blob: file,
            fileName: uploaded?.fileName ?? file.name,
            mimeType: uploaded?.mimeType ?? (file.type || 'application/octet-stream'),
            ...(uploaded ? { uploaded } : {}),
          };
        }),
        ...attachments
          .filter((attachment) => !uploadedPaths.has(attachment.storagePath))
          .map((attachment) => ({
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            uploaded: attachment,
          })),
      ];

      if ((!trimmed && queued.length === 0) || sendingRef.current) return false;
      sendingRef.current = true;

      /**
       * A line is queued where it is written (#1033): the store and its replay
       * intent commit in one transaction — the files' bytes or their already
       * uploaded descriptors included — so the bubble appears at once and the
       * outbox uploads and sends it whenever the connection allows. The
       * composer clears because the write is durable, not because it was
       * delivered — the clock says which.
       */
      if (store && senderId) {
        dispatch({ type: 'sendStarted' });
        try {
          const message = await store.enqueueMessage({
            conversationId,
            body: trimmed,
            senderId,
            attachments: queued,
          });
          dispatch({ type: 'messageAppended', message });
          // The queue and a staged clip are IndexedDB rows the browser may evict
          // under pressure. A committed write is the "real save" browsers weigh
          // for durable storage; ask once per page session, never on the read
          // path.
          requestPersistentStorageOnce();
          void engineRef.current?.flush();
          return true;
        } catch (error) {
          dispatch({ type: 'errorSet', message: failureOf(error, 'تعذّر إرسال الرسالة') });
          return false;
        } finally {
          dispatch({ type: 'sendFinished' });
          sendingRef.current = false;
        }
      }

      dispatch({ type: 'sendStarted' });

      // Only the bytes this call uploaded are removed on failure: the draft's
      // objects still belong to the draft, and the member can retry them.
      const fresh: ChatAttachmentInput[] = [];
      try {
        for (const file of files) {
          if (uploadedFiles?.get(file)) continue;
          fresh.push(await uploadChatAttachment(conversationId, file));
        }
        const uploaded = [
          ...files
            .map((file) => uploadedFiles?.get(file))
            .filter((attachment): attachment is ChatAttachmentInput => Boolean(attachment)),
          ...fresh,
          ...attachments.filter((attachment) => !uploadedPaths.has(attachment.storagePath)),
        ];

        const result = await sendChatMessage(conversationId, {
          ...(trimmed ? { body: trimmed } : {}),
          ...(uploaded.length > 0 ? { attachments: uploaded } : {}),
        });

        if (!result.success || !result.message) {
          await removeChatAttachmentObjects(fresh.map((attachment) => attachment.storagePath));
          dispatch({ type: 'errorSet', message: result.error ?? 'تعذّر إرسال الرسالة' });
          return false;
        }

        dispatch({ type: 'messageAppended', message: result.message });
        void storeRef.current?.saveMessages(conversationId, [result.message]);
        void storeRef.current?.previewMessage(conversationId, result.message);
        void refresh();
        // The files just spent allowance, so the composer's meters move with
        // them (#2325). A text-only send changes none of them.
        if (files.length > 0 || attachments.length > 0) void loadQuota();
        // Sending is activity too; the shell's heartbeat is at most 30s behind.
        void touchLastSeen().catch(() => undefined);
        return true;
      } catch (error) {
        await removeChatAttachmentObjects(fresh.map((attachment) => attachment.storagePath));
        // A refusal for the allowance is where the cached meters are refreshed
        // (#2325): the limit that was on screen is the one the server just
        // disowned, so asking again is what makes the next pick honest.
        if (error instanceof ApiError && error.status === 402) void loadQuota();
        dispatch({ type: 'errorSet', message: failureOf(error, 'تعذّر إرسال الرسالة') });
        return false;
      } finally {
        dispatch({ type: 'sendFinished' });
        sendingRef.current = false;
      }
    },
    [conversationId, identity, loadQuota, refresh]
  );

  /**
   * A shared point is painted immediately, but still goes straight to the
   * server and never through the outbox: a coordinate is true when it is
   * captured, so a replay tomorrow would pin the member where they no longer
   * are (ADR-0267). A failure keeps the line on screen with a retry that
   * reuses the same client id.
   */
  const deliverLocation = useCallback(
    async (clientId: string) => {
      const entry = locationEntriesRef.current.get(clientId);
      if (!entry || locationInFlightRef.current.has(clientId)) return false;
      locationInFlightRef.current.add(clientId);
      setPending((current) => ({ ...current, [clientId]: { status: 'queued' } }));

      try {
        const result = await sendChatMessage(conversationId, { ...entry.location, clientId });
        if (!result.success || !result.message) {
          throw new Error(result.error ?? 'تعذّر إرسال الموقع');
        }
        locationEntriesRef.current.delete(clientId);
        setPending((current) => {
          const next = { ...current };
          delete next[clientId];
          return next;
        });
        dispatch({ type: 'messageRemoved', messageId: entry.message.id });
        dispatch({ type: 'messagesMerged', messages: [result.message] });
        void storeRef.current?.saveMessages(conversationId, [result.message]);
        void storeRef.current?.previewMessage(conversationId, result.message);
        void touchLastSeen().catch(() => undefined);
        return true;
      } catch (error) {
        if (error instanceof ApiError && error.status === 402) void loadQuota();
        const message = failureOf(error, 'تعذّر إرسال الموقع');
        setPending((current) => ({
          ...current,
          [clientId]: { status: 'failed', error: message },
        }));
        return false;
      } finally {
        locationInFlightRef.current.delete(clientId);
      }
    },
    [conversationId, loadQuota]
  );

  const sendLocation = useCallback(
    async (location: ChatLocationInput) => {
      const senderId = identityUserId(identity);
      if (!senderId) return false;
      const clientId = newClientId();
      const message: ChatMessage = {
        id: `pending-location-${clientId}`,
        conversationId,
        senderId,
        senderKind: 'user',
        body: null,
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: new Date().toISOString(),
        clientId,
        attachments: [],
        location: {
          latitude: location.latitude,
          longitude: location.longitude,
          accuracy: location.accuracy ?? null,
          label: null,
        },
        replyTo: null,
      };
      locationEntriesRef.current.set(clientId, { message, location });
      dispatch({ type: 'messageAppended', message });
      setPending((current) => ({ ...current, [clientId]: { status: 'queued' } }));
      void storeRef.current?.previewMessage(conversationId, message);
      void deliverLocation(clientId);
      return true;
    },
    [conversationId, deliverLocation, identity]
  );

  const edit = useCallback(async (messageId: string, body: string) => {
    dispatch({ type: 'errorSet', message: null });

    try {
      const result = await editChatMessage(messageId, body);
      if (!result.success || !result.message) {
        dispatch({ type: 'errorSet', message: result.error ?? 'تعذّر تعديل الرسالة' });
        return false;
      }

      dispatch({ type: 'messageReplaced', message: result.message });
      void storeRef.current?.patchMessage(messageId, {
        body: result.message.body,
        editedAt: result.message.editedAt,
      });
      return true;
    } catch (error) {
      dispatch({ type: 'errorSet', message: failureOf(error, 'تعذّر تعديل الرسالة') });
      return false;
    }
  }, []);

  /**
   * Removal of a message of any age; the line then disappears from the thread
   * while the server keeps its tombstone (ADR-0113). The backend answers 403
   * only when the row is not the caller's or is already deleted, and that
   * sentence is what the dialog shows — a silent no-op was the bug (#843).
   */
  const remove = useCallback(async (messageId: string): Promise<string | null> => {
    try {
      const result = await deleteChatMessage(messageId);
      if (!result.success) return result.error ?? 'تعذّر حذف الرسالة';

      dispatch({ type: 'messageRemoved', messageId });
      void storeRef.current?.removeMessage(messageId);
      return null;
    } catch (error) {
      return failureOf(error, 'تعذّر حذف الرسالة');
    }
  }, []);

  /** Every lifecycle write refreshes: the screen is derived from the thread. */
  const act = useCallback(
    async (run: () => Promise<{ success: boolean; error?: string }>, fallback: string) => {
      try {
        const result = await run();
        await refresh();
        return result.success ? null : (result.error ?? fallback);
      } catch (error) {
        return failureOf(error, fallback);
      }
    },
    [refresh]
  );

  const respond = useCallback(
    (answer: 'accept' | 'decline') =>
      act(() => respondToChat(conversationId, answer), 'تعذّر تنفيذ الطلب'),
    [act, conversationId]
  );

  const withdraw = useCallback(
    () => act(() => withdrawChatRequest(conversationId), 'تعذّر إلغاء الطلب'),
    [act, conversationId]
  );

  const request = useCallback(
    () => act(() => requestChatThread(conversationId), 'تعذّر إرسال الطلب'),
    [act, conversationId]
  );

  const unblock = useCallback(
    async (peerId: string) => act(() => unblockChatUser(peerId), 'تعذّر إلغاء الحظر'),
    [act]
  );

  /**
   * An invite is a roster write, so the thread's own refresh is what draws the
   * invited member afterwards — the screen is derived from the thread here too.
   */
  const invite = useCallback(
    (memberIds: string[]) =>
      act(() => inviteChatMembers(conversationId, memberIds), 'تعذّرت دعوة الأعضاء'),
    [act, conversationId]
  );

  /**
   * A proposal's answer. The row that comes back replaces the one on screen, so
   * the card shows what the service said without waiting for a broadcast — and
   * a refusal is that row, not an exception.
   */
  const retrySend = useCallback(() => {
    for (const clientId of locationEntriesRef.current.keys()) {
      if (!locationInFlightRef.current.has(clientId)) void deliverLocation(clientId);
    }
    void engineRef.current?.retry();
  }, [deliverLocation]);

  /**
   * A row opens an attachment through the shared media session: the device's
   * copy when it has one — a queued line's file, or a file read before (#1033)
   * — otherwise the server's signed URL, cached after it lands. An explicit
   * download always asks for the attachment disposition, because a cached page
   * URL must never leak into a save action.
   */
  const attachmentUrl = useCallback(
    async (
      attachment: ChatAttachment,
      options: { download?: boolean } = {}
    ): Promise<string | null> => {
      const store = await storeGateFor(storeGateKey).promise;
      if (options.download) {
        if (store) {
          const localKey = localAttachmentMediaKey(attachment.id);
          const blob = await store.getMedia(localKey ?? attachmentMediaKey(attachment.id));
          if (blob) return URL.createObjectURL(blob);
        }
        const file = await getChatAttachmentUrl(conversationId, attachment.id, {
          download: true,
        });
        return file?.url ?? null;
      }
      return mediaSession.resolve(store, conversationId, attachment);
    },
    [conversationId, mediaSession, storeGateFor, storeGateKey]
  );

  /**
   * A generated file follows the same rule as an attachment (#1033 extended):
   * bytes a member has already viewed come back from the device's private
   * media store — so the first view keeps them readable offline — and the
   * first view caches the route's redirected bytes under the same LRU budget.
   */
  const mediaUrl = useCallback(
    async (media: ChatMedia): Promise<string | null> => {
      const store = storeRef.current;
      const key = generatedMediaKey(media.url);
      if (store) {
        const cached = await store.getMedia(key);
        if (cached) return URL.createObjectURL(cached);
      }
      if (!store) return media.url;
      const location = chatMediaLocation(media.url);
      const blob = await cacheGeneratedMedia(
        store,
        location.conversationId ?? conversationId,
        media
      );
      return blob ? URL.createObjectURL(blob) : media.url;
    },
    [conversationId]
  );

  const mediaDownloadUrl = useCallback(async (media: ChatMedia): Promise<string | null> => {
    const store = storeRef.current;
    const key = generatedMediaKey(media.url);
    if (store) {
      const cached = await store.getMedia(key);
      if (cached) return URL.createObjectURL(cached);
    }
    const downloaded = await getChatMediaDownloadUrl(media);
    return downloaded ?? media.url;
  }, []);

  const resolveAction = useCallback(
    async (actionId: string, answer: 'confirm' | 'reject'): Promise<string | null> => {
      dispatch({ type: 'errorSet', message: null });
      try {
        const action =
          answer === 'confirm'
            ? await confirmChatAgentAction(conversationId, actionId)
            : await rejectChatAgentAction(conversationId, actionId);

        dispatch({ type: 'actionReplaced', action });
        // The proposal is answered, so the row's "needs you" line is done
        // (ADR-0173). A no-op for a thread with no assistant turn.
        clearAssistantTurn(conversationId);

        // An applied tool has now run before the member, which is the one
        // precondition a grant has (ADR-0180, decision 2). Re-read the lists so
        // its own card can offer «اسمح دائماً» the moment it settles.
        if (answer === 'confirm') void loadGrants();

        const reason = action.result?.error;
        return action.status === 'failed' && typeof reason === 'string' ? reason : null;
      } catch (error) {
        return failureOf(error, 'تعذّر تنفيذ الإجراء');
      }
    },
    [conversationId, loadGrants]
  );

  /**
   * The first frame. The snapshot stands in only while the reducer holds
   * nothing — the store is still opening, or the read failed with no cached
   * thread — and only for the conversation it names. A read that answers "this
   * thread is gone" is a real answer (an empty thread, not a failure), so it
   * wins over the snapshot and the screen says so.
   */
  const paintedFromSnapshot =
    restored !== null && thread === null && messages.length === 0 && (isLoading || readFailed)
      ? restored
      : null;

  // What the screen rendered, for the next cold entry (#495). A snapshot is
  // never recorded from itself: only the reducer's own answer is durable.
  const recorded = useMemo(() => {
    if (isLoading || thread === null) return null;
    return { conversationId, thread: withoutLivePhase(thread), messages, actions, cursor };
  }, [conversationId, thread, messages, actions, cursor, isLoading]);
  useSnapshotRecorder(identity, CHAT_THREAD_SNAPSHOT_ROUTE, recorded, { trim: trimChatThread });

  return {
    thread: paintedFromSnapshot ? paintedFromSnapshot.thread : thread,
    messages: paintedFromSnapshot ? paintedFromSnapshot.messages : messages,
    actions: paintedFromSnapshot ? paintedFromSnapshot.actions : actions,
    isLoading: isLoading && paintedFromSnapshot === null,
    isSending,
    error,
    readFailed,
    hasOlder: (paintedFromSnapshot ? paintedFromSnapshot.cursor : cursor) !== null,
    pending,
    quota,
    loadQuota,
    refresh,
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
    invite,
    resolveAction,
    grantableTools,
    grantedTools,
    grantTool,
  };
}
