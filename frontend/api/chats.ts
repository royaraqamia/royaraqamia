import {
  chatPresenceTopic,
  CHAT_PRESENCE_EVENTS,
  chatPresenceEventOf,
} from '@/shared/contracts/chat-constants';
import type {
  ChatPresenceEvent,
  ChatPresenceState,
  ChatAgentEvent,
  ChatAssistantState,
  ChatAttachmentQuota,
  ChatConversationSummary,
  ChatThreadPage,
  ChatMessage,
  ChatMessagePage,
  ChatMessageSendInput,
  ChatAttachmentInput,
  ChatLocationInput,
  ChatPeer,
  ChatPreview,
  ChatThread,
} from '@/shared/contracts/chat';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import { chatMediaFileName } from '@/shared/contracts/chat-media-file-name';
import { chatMediaLocation } from '@/shared/contracts/chat-media-constants';
import type { ScreenContextInput } from '@/shared/contracts/screen-context';
import type { VisualSpec } from '@/shared/contracts/visual';
import type { TeamSpecialist, TeamThreadStart } from '@/shared/contracts/team';
import { loadTeamCatalogue } from '@/frontend/state/specialist-catalogue-cache';
import { ApiError, fetchAuthorized, request } from '@/frontend/transport/http';
import {
  joinBroadcastChannel,
  subscribeToPostgresChanges,
} from '@/frontend/transport/supabase/realtime';

/**
 * The chats surface's transport.
 *
 * Every call answers a body whose `success` the caller must check; a policy
 * refusal (not a member, blocked, request already answered) arrives as a 4xx
 * with an Arabic sentence, and it is shown rather than thrown — a chat is a
 * place where "you cannot post here" is a state, not an outage.
 */

interface ChatThreadsResponse {
  success: boolean;
  threads?: ChatConversationSummary[];
  nextCursor?: string | null;
  error?: string;
}

interface ChatThreadResponse {
  success: boolean;
  thread?: ChatThread;
  error?: string;
}

interface ChatAttachmentQuotaResponse {
  success: boolean;
  quota?: ChatAttachmentQuota;
  error?: string;
}

interface ChatMessagesResponse extends ChatMessagePage {
  success: boolean;
  error?: string;
}

interface ChatMessageResponse {
  success: boolean;
  message?: ChatMessage;
  error?: string;
}

interface ChatMessageVisualResponse {
  success: boolean;
  visual?: VisualSpec;
  error?: string;
}

interface ChatStartResponse {
  success: boolean;
  conversationId?: string;
  error?: string;
}

interface ChatOkResponse {
  success: boolean;
  error?: string;
}

interface ChatAttachmentResponse {
  success: boolean;
  url?: string;
  fileName?: string;
  inline?: boolean;
  error?: string;
}

/**
 * One bounded page of the Chats tab. The first call sends no cursor; a page
 * step sends the opaque `(last_message_at, id)` the server returned (#1803).
 */
export async function getChatThreads(cursor: string | null = null): Promise<ChatThreadPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const result = await request<ChatThreadsResponse>(`/api/chats${query}`, { cache: 'no-store' });
  return { threads: result.threads ?? [], nextCursor: result.nextCursor ?? null };
}

/** The hub's archive: the rows the tab hides, through the same projection (#2012). */
export async function getArchivedChatThreads(): Promise<ChatConversationSummary[]> {
  const result = await request<{ success: boolean; threads?: ChatConversationSummary[] }>(
    '/api/chats/archived',
    { cache: 'no-store' }
  );
  return result.threads ?? [];
}

/**
 * The roster a member hires from (#2012): the build's catalogue document plus
 * this member's connected app ids, merged once per call.
 *
 * The catalogue half is static and cached for the document's lifetime, so a
 * hub → thread → back does not download it twice; the merge itself is cheap
 * and stays per-read, because the connections are the member's own state.
 */
export async function getTeamSpecialists(): Promise<TeamSpecialist[]> {
  const [catalogue, connections] = await Promise.all([
    loadTeamCatalogue(),
    request<{ success: boolean; connectedApps?: string[] }>('/api/chats/specialists', {
      cache: 'no-store',
    }),
  ]);
  const connected = new Set(connections.connectedApps ?? []);
  return catalogue.specialists.map((entry) => ({
    ...entry,
    requiredApps: entry.requiredApps.map((app) => ({ ...app, connected: connected.has(app.id) })),
  }));
}

/** One thread under a catalogue key; the hub navigates to the id (#2012). */
export async function startSpecialistThread(specialistKey: string): Promise<TeamThreadStart> {
  return request<TeamThreadStart>('/api/chats/specialist-threads', {
    method: 'POST',
    body: JSON.stringify({ specialistKey }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function getChatThread(id: string): Promise<ChatThread | null> {
  // The header, without the composer's meters (#2325): this read belongs to
  // anyone who opens a thread, including the floating panel that rarely sends a
  // file. The quota route answers them where a file is staged.
  const result = await request<ChatThreadResponse>(`/api/chats/${id}?quota=0`, {
    cache: 'no-store',
  });
  return result.thread ?? null;
}

/**
 * The composer's meters, asked for by the screen that stages a file (#2325).
 * One read on that screen, none on the ones that only read.
 */
export async function getChatAttachmentQuota(id: string): Promise<ChatAttachmentQuota | null> {
  const result = await request<ChatAttachmentQuotaResponse>(`/api/chats/${id}/attachment-quota`, {
    cache: 'no-store',
  });
  return result.success ? (result.quota ?? null) : null;
}

/**
 * The peer's last seen, for the header's poll (ADR 0212). Deliberately narrower
 * than `getChatThread`: a full refresh would stamp our own read watermark.
 */
export async function getChatPresence(id: string): Promise<string | null> {
  const result = await request<{ lastSeenAt?: string | null }>(`/api/chats/${id}/presence`, {
    cache: 'no-store',
  });
  return result.lastSeenAt ?? null;
}

/**
 * One page of a thread. `before` steps back from the oldest line held; `after`
 * asks only for what is newer than the newest line held, so a live insert costs
 * a delta instead of the page (#2262). `after` is the newest line's
 * `createdAt`, and the server answers the newest page if more than one page
 * arrived, which is the caller's cue to do a full read instead.
 */
export async function getChatMessages(
  id: string,
  query: { before?: string | null; after?: string | null; withThread?: boolean } = {}
): Promise<ChatMessagePage> {
  const search = new URLSearchParams();
  if (query.before) search.set('before', query.before);
  if (query.after) search.set('after', query.after);
  if (query.withThread) {
    search.set('with', 'thread');
    // The header rides the page, but the composer's meters do not (#2325): the
    // quota route answers those when the screen stages a file.
    search.set('quota', '0');
  }
  const suffix = search.toString();
  const result = await request<ChatMessagesResponse>(
    `/api/chats/${id}/messages${suffix ? `?${suffix}` : ''}`,
    { cache: 'no-store' }
  );
  return {
    messages: result.messages ?? [],
    nextCursor: result.nextCursor ?? null,
    thread: result.thread ?? null,
    actions: result.actions ?? [],
  };
}

/**
 * One stored drawing, read by the row that is about to draw it (#2324). A page
 * read carries only `hasVisual`; the SVG is asked for as the row approaches the
 * viewport, so a thread the reader never scrolls does not pay for it.
 */
export async function getChatMessageVisual(messageId: string): Promise<VisualSpec | null> {
  const result = await request<ChatMessageVisualResponse>(
    `/api/chats/messages/${encodeURIComponent(messageId)}/visual`,
    { cache: 'no-store' }
  );
  return result.visual ?? null;
}

export async function startDirectChat(
  userId: string,
  origin: 'profile' | 'picker' = 'profile'
): Promise<ChatStartResponse> {
  return request<ChatStartResponse>('/api/chats', {
    method: 'POST',
    body: JSON.stringify({ userId, origin }),
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Invite more members into a group the caller is active in. */
export async function inviteChatMembers(
  id: string,
  memberIds: string[]
): Promise<ChatOkResponse & { added?: number }> {
  return request<ChatOkResponse & { added?: number }>(`/api/chats/${id}/participants`, {
    method: 'POST',
    body: JSON.stringify({ memberIds }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function sendChatMessage(
  id: string,
  input: ChatMessageSendInput
): Promise<ChatMessageResponse> {
  return request<ChatMessageResponse>(`/api/chats/${id}/messages`, {
    method: 'POST',
    body: JSON.stringify(input),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function editChatMessage(
  messageId: string,
  body: string
): Promise<ChatMessageResponse> {
  return request<ChatMessageResponse>(`/api/chats/messages/${messageId}`, {
    method: 'PATCH',
    body: JSON.stringify({ body }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function deleteChatMessage(messageId: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/messages/${messageId}`, { method: 'DELETE' });
}

/** One attachment's signed URL and what it may be drawn as (#2302). */
export interface ChatAttachmentFile {
  id: string;
  url: string;
  fileName: string;
  mimeType: string;
  inline: boolean;
}

/**
 * One page's signed URLs in one request (#2302).
 *
 * A thread's pictures used to be signed one at a time, when each picture
 * mounted. The page is what the reader is looking at, so it is also what one
 * answer covers; the single route below stays for a file the page did not name.
 */
export async function getChatAttachmentUrls(
  conversationId: string,
  attachmentIds: readonly string[]
): Promise<ChatAttachmentFile[]> {
  if (attachmentIds.length === 0) return [];
  const result = await request<{ success: boolean; files?: ChatAttachmentFile[] }>(
    `/api/chats/${conversationId}/attachments?ids=${encodeURIComponent(attachmentIds.join(','))}`,
    { cache: 'no-store' }
  );
  return result.files ?? [];
}

/**
 * One attachment's short-lived signed URL. The client never holds the object
 * path: it names the thread and the attachment, and the server answers a URL a
 * minute long — anything else is a file the browser was told to download.
 */
export async function getChatAttachmentUrl(
  conversationId: string,
  attachmentId: string,
  options: { download?: boolean } = {}
): Promise<{ url: string; fileName: string; inline: boolean } | null> {
  const query = options.download ? '?download=1' : '';
  const result = await request<ChatAttachmentResponse>(
    `/api/chats/${conversationId}/attachments/${attachmentId}${query}`,
    { cache: 'no-store' }
  );

  if (!result.success || !result.url) return null;
  return { url: result.url, fileName: result.fileName ?? '', inline: result.inline === true };
}

/**
 * One generated file's explicit download URL: the same membership-checked
 * signed storage URL as the media route, signed with an attachment disposition
 * and its display name so no webview or browser needs to render it.
 */
/**
 * A draft attachment's signed URL. The bytes already sit in the bucket under
 * `{conversationId}/...` from the moment a pick starts uploading (#2419), but
 * no message row exists yet to name it. The same membership-checked generated
 * media route signs the path (it pins the path to its conversation), so the
 * restored composer tile can open the native/viewer door before the send.
 */
export async function getChatStoredFileUrl(
  storagePath: string,
  fileName?: string
): Promise<string | null> {
  const conversationId = storagePath.split('/')[0];
  if (!conversationId || !storagePath.startsWith(`${conversationId}/`)) return null;
  const query = new URLSearchParams({
    conversationId,
    path: storagePath,
    download: '1',
  });
  if (fileName) query.set('name', fileName);
  const result = await request<{ success: boolean; url?: string }>(
    `/api/chats/media?${query.toString()}`,
    { cache: 'no-store' }
  );
  return result.url ?? null;
}

export async function getChatMediaDownloadUrl(media: ChatMedia): Promise<string | null> {
  const location = chatMediaLocation(media.url);
  if (!location.conversationId || !location.path) return null;
  const query = new URLSearchParams({
    conversationId: location.conversationId,
    path: location.path,
    download: '1',
    name: chatMediaFileName(media),
  });
  const result = await request<{ success: boolean; url?: string }>(
    `/api/chats/media?${query.toString()}`,
    { cache: 'no-store' }
  );
  return result.url ?? null;
}

export async function respondToChat(
  id: string,
  answer: 'accept' | 'decline'
): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/respond`, {
    method: 'POST',
    body: JSON.stringify({ answer }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function markChatRead(id: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/read`, {
    method: 'POST',
    body: JSON.stringify({}),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function leaveChat(id: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/leave`, { method: 'POST' });
}

/** Put a thread away; it leaves the list and frees a specialist slot (#2011). */
export async function archiveChat(id: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/archive`, { method: 'POST' });
}

/** Bring an archived thread back (#2011). */
export async function unarchiveChat(id: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/unarchive`, { method: 'POST' });
}

export async function reportChat(
  id: string,
  reason: string,
  reportedUserId?: string | null
): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/report`, {
    method: 'POST',
    body: JSON.stringify({ reason, reportedUserId: reportedUserId ?? null }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function blockChatUser(userId: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>('/api/chats/blocks', {
    method: 'POST',
    body: JSON.stringify({ userId }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function unblockChatUser(userId: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/blocks/${userId}`, { method: 'DELETE' });
}

/**
 * The "new chat" picker: verified members matching the term.
 *
 * The term is carried as the request's own signal so a member still typing can
 * abort the answer they no longer want (#2303); an aborted read throws the
 * browser's own `AbortError` rather than the Arabic network sentence.
 */
export async function searchChatMembers(
  query: string,
  options: { signal?: AbortSignal } = {}
): Promise<ChatPeer[]> {
  if (query.trim().length < 2) return [];
  const result = await request<{ success: boolean; members?: ChatPeer[] }>(
    `/api/chats/members?q=${encodeURIComponent(query.trim())}`,
    { cache: 'no-store', signal: options.signal }
  );
  return result.members ?? [];
}

/** The pre-chat screen: the member a handle names, and the thread already open. */
export async function getChatPreview(username: string): Promise<ChatPreview> {
  return request<{ success: boolean } & ChatPreview>(
    `/api/chats/preview?to=${encodeURIComponent(username)}`,
    { cache: 'no-store' }
  );
}

/** The requester takes a pending request back; it closes for both sides. */
export async function withdrawChatRequest(id: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/withdraw`, { method: 'POST' });
}

/** Ask again on a closed thread: the same conversation goes back to waiting. */
export async function requestChatThread(id: string): Promise<ChatOkResponse> {
  return request<ChatOkResponse>(`/api/chats/${id}/request`, { method: 'POST' });
}

/** The members the caller has blocked, with their public face attached. */
export async function getBlockedChatMembers(): Promise<ChatPeer[]> {
  const result = await request<{ success: boolean; blocked?: ChatPeer[] }>('/api/chats/blocks', {
    cache: 'no-store',
  });
  return result.blocked ?? [];
}

/**
 * Mint the general assistant's thread immediately before its first message.
 *
 * The floating panel calls this from its send handler, never from opening the
 * sheet, so the row is created on the first message (#1859). The draft screen
 * needs a *new* thread and asks `createAssistantChat`.
 */
export async function startAssistantChat(): Promise<ChatStartResponse> {
  return request<ChatStartResponse>('/api/chats/assistant', { method: 'POST' });
}

/**
 * Mint a *new* general-assistant thread, empty until its first message.
 *
 * `startAssistantChat` is the panel's idempotent door: one general thread per
 * member. A draft is the opposite — every sent first message is its own chat
 * (ADR-0234's amendment) — and a draft that carries files has to create the
 * row before it can upload them, because the storage policy reads the thread id
 * from the object's first folder. The row stays invisible to both list reads
 * until its first message lands (ADR-0242).
 */
export async function createAssistantChat(): Promise<ChatStartResponse> {
  return request<ChatStartResponse>('/api/chats/assistant/new', { method: 'POST' });
}

/** A fresh id per screen, so a retried read cannot count as a second open. */
function openingEventId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

/**
 * Whether the assistant is configured, how much of today is left, and — when a
 * first screen asks for it — the questions projected from the tool registry.
 */
export async function getChatAssistant(
  options: { opening?: boolean } = {}
): Promise<ChatAssistantState> {
  const query = options.opening ? `?opening=1&event=${encodeURIComponent(openingEventId())}` : '';
  const result = await request<{ success: boolean } & ChatAssistantState>(
    `/api/chats/assistant${query}`,
    { cache: 'no-store' }
  );
  return {
    available: result.available === true,
    allowance: result.allowance,
    ...(result.threadId !== undefined ? { threadId: result.threadId } : {}),
    ...(result.opening ? { opening: result.opening } : {}),
  };
}

interface ChatAgentActionResponse {
  success: boolean;
  action?: ChatAgentAction;
  /** The reason a confirmed action failed, drawn on its card. */
  error?: string;
}

/**
 * The member's answer to a proposal (ADR-0113, #818). Confirming runs the write
 * as this member; a refusal comes back as the `failed` row with its reason, not
 * as a thrown error, because the card is where it is read.
 */
export async function confirmChatAgentAction(
  conversationId: string,
  actionId: string
): Promise<ChatAgentAction> {
  const result = await request<ChatAgentActionResponse>(
    `/api/chats/${conversationId}/agent-actions/${actionId}/confirm`,
    { method: 'POST' }
  );
  if (!result.action) throw new ApiError(result.error ?? 'تعذّر تنفيذ الإجراء');
  return result.action;
}

/** Declining: the row becomes `rejected` and nothing runs. */
export async function rejectChatAgentAction(
  conversationId: string,
  actionId: string
): Promise<ChatAgentAction> {
  const result = await request<ChatAgentActionResponse>(
    `/api/chats/${conversationId}/agent-actions/${actionId}/reject`,
    { method: 'POST' }
  );
  if (!result.action) throw new ApiError(result.error ?? 'تعذّر إلغاء الإجراء');
  return result.action;
}

/** A server message the stream never opened with, since SSE carries its own. */
async function agentRefusal(response: Response): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: unknown };
  return typeof data.error === 'string' && data.error.trim()
    ? data.error
    : 'تعذّر إرسال السؤال. حاول مرّة أخرى.';
}

/**
 * The cursor of a turn the browser may still rejoin (ADR-0233 decision 3).
 *
 * It lives in localStorage, not React state: a reload creates a new hook, and
 * the whole point of the durable turn is that the new hook finds the old turn.
 * The buffer is the source of truth; this is only the reader's bookmark.
 */
interface StoredAssistantTurn {
  turnId: string;
  after: number;
}

const DURABLE_TURN_KEY = 'royaraqamia:assistant-turn';

function storedTurns(): Map<string, StoredAssistantTurn> {
  if (typeof window === 'undefined') return new Map();
  try {
    const raw = window.localStorage.getItem(DURABLE_TURN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
    return new Map(Object.entries(parsed as Record<string, StoredAssistantTurn>));
  } catch {
    return new Map();
  }
}

function writeStoredTurns(all: Map<string, StoredAssistantTurn>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DURABLE_TURN_KEY, JSON.stringify(Object.fromEntries(all)));
  } catch {
    // A full or disabled store must never fail a turn: the thread's own read
    // still shows the stored answer.
  }
}

/** The turn a reopened thread should tail, if any. */
export function pendingTurnFor(conversationId: string): StoredAssistantTurn | null {
  return storedTurns().get(conversationId) ?? null;
}

function rememberTurn(conversationId: string, turnId: string, after: number): void {
  const all = storedTurns();
  all.set(conversationId, { turnId, after });
  writeStoredTurns(all);
}

function forgetTurn(conversationId: string): void {
  const all = storedTurns();
  if (!all.has(conversationId)) return;
  all.delete(conversationId);
  writeStoredTurns(all);
}

function clientMessageId(): string | undefined {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return undefined;
}

/**
 * Start a turn and return its id, without tailing it.
 *
 * The draft screen uses this after it has minted the conversation and uploaded
 * the first message's files: the turn belongs to the server once the POST
 * answers, so the screen navigates to the thread and lets the thread read the
 * answer. A closed reader is not a cancellation (ADR-0233).
 */
export async function startChatAgentTurn(
  id: string,
  body: string,
  attachments?: ChatAttachmentInput[] | null,
  screen?: ScreenContextInput | null,
  signal?: AbortSignal,
  location?: ChatLocationInput | null
): Promise<{ turnId: string; message?: ChatMessage }> {
  let response: Response;
  try {
    response = await fetchAuthorized(`/api/chats/${id}/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...(signal ? { signal } : {}),
      body: JSON.stringify({
        body,
        clientId: clientMessageId(),
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
        ...(screen ? { screen } : {}),
        ...(location ? { location } : {}),
      }),
    });
  } catch (cause) {
    throw new ApiError('تعذّر الاتصال بالخادم. تحقّق من اتصالك ثم أعد المحاولة.', undefined, {
      cause,
    });
  }

  if (!response.ok) throw new ApiError(await agentRefusal(response), response.status);

  const started = (await response.json().catch(() => ({}))) as {
    turnId?: string;
    message?: ChatMessage;
  };
  if (!started.turnId) throw new ApiError('تعذّر بدء الردّ. حاول مرّة أخرى.', response.status);
  rememberTurn(id, started.turnId, 0);
  return { turnId: started.turnId, ...(started.message ? { message: started.message } : {}) };
}

/**
 * Start a turn, then tail it from a durable buffer (ADR-0233).
 *
 * The POST answers JSON with the turn id; it never carries the answer. The
 * `question` frame is synthesized from that response so the composer keeps the
 * one bubble it painted, and every later frame is read from the event route.
 * Aborting this reader is not a cancellation — it is only a closed tab.
 */
export async function streamChatAgentTurn(
  id: string,
  body: string,
  onEvent: (event: ChatAgentEvent) => void,
  attachments?: ChatAttachmentInput[] | null,
  screen?: ScreenContextInput | null,
  signal?: AbortSignal,
  location?: ChatLocationInput | null
): Promise<void> {
  const { turnId, message } = await startChatAgentTurn(
    id,
    body,
    attachments,
    screen,
    signal,
    location
  );
  if (message) onEvent({ type: 'question', message });
  await tailUntilSettled(id, turnId, onEvent, signal);
}

/**
 * Replay from a cursor, then tail until the turn settles (ADR-0233 decision 3).
 *
 * `Last-Event-ID` carries the cursor on a reconnect; `?after=` is the first
 * open, where there is no header yet. Every frame's `id:` advances the local
 * bookmark, so a second disconnect resumes from exactly where this one stopped.
 */
export async function subscribeChatAgentTurn(
  id: string,
  turnId: string,
  onEvent: (event: ChatAgentEvent) => void,
  options: { after?: number; signal?: AbortSignal } = {}
): Promise<void> {
  const after = options.after ?? 0;
  const url = `/api/chats/${id}/turns/${turnId}/events${after > 0 ? `?after=${after}` : ''}`;
  let response: Response;
  try {
    response = await fetchAuthorized(url, {
      headers: after > 0 ? { 'Last-Event-ID': String(after) } : {},
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (cause) {
    throw new ApiError('تعذّر الاتصال بالخادم. تحقّق من اتصالك ثم أعد المحاولة.', undefined, {
      cause,
    });
  }

  if (!response.ok || !response.body)
    throw new ApiError(await agentRefusal(response), response.status);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let cursor = after;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      for (;;) {
        const boundary = buffer.indexOf('\n\n');
        if (boundary === -1) break;
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        const idLine = frame.split('\n').find((part) => part.startsWith('id:'));
        const dataLine = frame.split('\n').find((part) => part.startsWith('data:'));
        if (!dataLine) continue;

        const next = Number.parseInt(idLine?.slice('id:'.length).trim() ?? '', 10);
        if (Number.isFinite(next) && next > cursor) cursor = next;
        rememberTurn(id, turnId, cursor);

        try {
          const event = JSON.parse(dataLine.slice('data:'.length).trim()) as ChatAgentEvent;
          onEvent(event);
          if (event.type === 'done' || event.type === 'error') forgetTurn(id);
        } catch {
          // A frame the parser cannot read is dropped; the next one still arrives.
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function streamRetryable(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status === undefined) return true;
    return error.status === 408 || error.status === 429 || error.status >= 500;
  }
  return true;
}

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    let settled = false;
    const timer = setTimeout(done, ms);
    const win = typeof window !== 'undefined' ? window : null;
    const doc = typeof document !== 'undefined' ? document : null;
    function done() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      win?.removeEventListener('online', done);
      doc?.removeEventListener('visibilitychange', onVisible);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    function onVisible() {
      if (doc?.visibilityState === 'visible') done();
    }
    win?.addEventListener('online', done);
    doc?.addEventListener('visibilitychange', onVisible);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * Follow a turn's durable buffer until it settles, surviving a dropped socket
 * or a backgrounded app. The cursor lives in localStorage, so a reconnect
 * replays exactly what this reader missed — and a closed app never cancels the
 * server-side turn.
 */
async function tailUntilSettled(
  id: string,
  turnId: string,
  onEvent: (event: ChatAgentEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  let attempt = 0;
  for (;;) {
    if (signal?.aborted) return;
    const stored = pendingTurnFor(id);
    if (!stored || stored.turnId !== turnId) return;
    try {
      await subscribeChatAgentTurn(id, turnId, onEvent, { after: stored.after, signal });
      attempt = 0;
    } catch (error) {
      if (signal?.aborted) throw error;
      if (!streamRetryable(error)) throw error;
    }
    if (signal?.aborted) return;
    if (!pendingTurnFor(id)) return;
    attempt += 1;
    await waitForRetry(Math.min(1_000 * 2 ** Math.min(attempt - 1, 4), 15_000), signal);
  }
}

/** Rejoin the turn a reopened thread was reading, if there is one. */
export async function resumePendingChatAgentTurn(
  id: string,
  onEvent: (event: ChatAgentEvent) => void,
  signal?: AbortSignal
): Promise<boolean> {
  const stored = pendingTurnFor(id);
  if (!stored) return false;
  await tailUntilSettled(id, stored.turnId, onEvent, signal);
  return true;
}

/** The member's stop: a closed tab is not one, so this is its own route. */
export async function stopChatAgentTurn(id: string, turnId: string): Promise<void> {
  await fetchAuthorized(`/api/chats/${id}/turns/${turnId}/stop`, { method: 'POST' }).catch(
    () => undefined
  );
  forgetTurn(id);
}

/** The longest `in.(...)` the list's message binding carries before it goes table-wide. */
export const CHAT_LIST_FILTER_MAX = 100;

/**
 * Each subscription gets its own channel name: `supabase.channel(name)` answers
 * a live channel with that name, so a re-subscribe under the same name would add
 * a second binding instead of replacing the first (#2262).
 */
let chatListChannelSequence = 0;

/**
 * The list's hint (ADR-0060): a message or a participant change means "pull
 * again", never "here is the row". RLS decides what actually arrives.
 *
 * The message binding names the conversations the list holds, so a thread past
 * the page the member stopped at costs nothing until it is read. A new
 * conversation still reaches the list through the roster binding — its first
 * row is the caller's own participant row — and a set too long for a filter
 * falls back to the table-wide binding, which RLS still bounds to the member's
 * threads (#2262).
 */
/**
 * One conversation's own row (the server-projected live phase, archive state):
 * a phase change is a hint to re-read the row, never a payload the client
 * parses itself. RLS bounds the binding to threads the member can read.
 */
let chatConversationChannelSequence = 0;

export function subscribeToChatConversation(
  conversationId: string,
  onChange: () => void
): () => void {
  const sequence = (chatConversationChannelSequence += 1);
  return subscribeToPostgresChanges({
    channel: `chat-conversation:${conversationId}:${sequence}`,
    table: 'chat_conversations',
    filter: `id=eq.${conversationId}`,
    handlers: { onInsert: () => undefined, onUpdate: onChange, onDelete: () => undefined },
  });
}

/** The list's rows: one binding for the conversations currently on screen. */
export function subscribeToChatConversationList(
  conversationIds: readonly string[],
  onChange: () => void
): () => void {
  const ids = [...new Set(conversationIds)];
  const sequence = (chatConversationChannelSequence += 1);
  const filter: string | null | undefined =
    ids.length === 0
      ? undefined
      : ids.length <= CHAT_LIST_FILTER_MAX
        ? `id=in.(${ids.map((id) => `"${id}"`).join(',')})`
        : null;
  return subscribeToPostgresChanges({
    channel: `chat-conversation-list:${sequence}`,
    table: 'chat_conversations',
    ...(filter ? { filter } : {}),
    handlers: { onInsert: () => undefined, onUpdate: onChange, onDelete: () => undefined },
  });
}

export function subscribeToChatList(
  userId: string,
  conversationIds: readonly string[],
  onChange: () => void
): () => void {
  const ids = [...new Set(conversationIds)];
  const sequence = (chatListChannelSequence += 1);
  /**
   * `undefined` = nothing to hear (an empty list; a new thread arrives through
   * the roster binding), `null` = too many ids for a filter.
   */
  const filter: string | null | undefined =
    ids.length === 0
      ? undefined
      : ids.length <= CHAT_LIST_FILTER_MAX
        ? `conversation_id=in.(${ids.map((id) => `"${id}"`).join(',')})`
        : null;

  const stopMessages =
    filter === undefined
      ? () => {}
      : subscribeToPostgresChanges({
          channel: `chats-list:${userId}:${sequence}`,
          table: 'chat_messages',
          ...(filter ? { filter } : {}),
          handlers: { onInsert: onChange, onUpdate: onChange, onDelete: onChange },
        });

  const stopParticipants = subscribeToPostgresChanges({
    channel: `chats-invites:${userId}:${sequence}`,
    table: 'chat_participants',
    filter: `user_id=eq.${userId}`,
    handlers: { onInsert: onChange, onUpdate: onChange, onDelete: onChange },
  });

  return () => {
    stopMessages();
    stopParticipants();
  };
}

/**
 * One open thread: new lines, edits and tombstones for this conversation.
 *
 * The kind is the caller's: an insert is a line it may fetch as a delta, while
 * an edit or a tombstone changes a line already on screen and needs the page
 * again (#2262).
 */
export function subscribeToChatThread(
  conversationId: string,
  onChange: (change: 'insert' | 'update' | 'delete') => void
): () => void {
  return subscribeToPostgresChanges({
    channel: `chat-thread:${conversationId}`,
    table: 'chat_messages',
    filter: `conversation_id=eq.${conversationId}`,
    handlers: {
      onInsert: () => onChange('insert'),
      onUpdate: () => onChange('update'),
      onDelete: () => onChange('delete'),
    },
  });
}

/**
 * The roster of an open thread: a receipt is a peer's watermark moving, which is
 * a `chat_participants` update and never a message. Without this the sender's
 * «قُرئت» would wait for the peer's next line (#816).
 */
export function subscribeToChatRoster(conversationId: string, onChange: () => void): () => void {
  return subscribeToPostgresChanges({
    channel: `chat-roster:${conversationId}`,
    table: 'chat_participants',
    filter: `conversation_id=eq.${conversationId}`,
    handlers: { onInsert: onChange, onUpdate: onChange, onDelete: onChange },
  });
}

export interface ChatPresenceChannel {
  /** Say the caller is writing or recording. The throttle is the caller's. */
  announce: (state: ChatPresenceState) => void;
  /** Say the state ended, so the indicator goes now rather than on expiry. */
  stop: () => void;
  leave: () => void;
}

/**
 * One conversation's presence, read and written on the same topic (ADR-0167).
 *
 * Both members join `presence:<conversation id>`: the policy admits an active
 * member of an active direct thread, and Realtime authorises the join against
 * the `select` policy, so a write-only subscription is not available. One
 * channel therefore serves both halves — the member hears the peer and says
 * what they are doing through the same join.
 *
 * Nothing here is stored: the topic carries an identity and a state, never a
 * message (ADR-0113), and the payload is filtered against the thread the caller
 * already holds.
 */
export function joinChatPresenceChannel(
  conversationId: string,
  selfId: string,
  onEvent: (event: ChatPresenceEvent) => void
): ChatPresenceChannel {
  const channel = joinBroadcastChannel({
    topic: chatPresenceTopic(conversationId),
    handlers: {
      [CHAT_PRESENCE_EVENTS.presence]: (payload) => {
        const event = chatPresenceEventOf(payload, selfId);
        if (event && event.conversationId === conversationId) onEvent(event);
      },
    },
  });

  const publish = (state: ChatPresenceEvent['state']) => {
    channel.send(CHAT_PRESENCE_EVENTS.presence, {
      conversationId,
      userId: selfId,
      state,
    });
  };

  return {
    announce: (state) => publish(state),
    stop: () => publish('stop'),
    leave: channel.leave,
  };
}
