import type { NextRequest } from 'next/server';

import {
  createChatAgentResumeService,
  createChatAgentToolsDeps,
  createSupabaseChatAgentActionService,
  createChatTurnEventReader,
  createChatTurnRunnerService,
  createChatTurnStartService,
  createSupabaseChatAgentService,
  createSupabaseChatService,
  createSpecialistConnectionsService,
  createVisualRenderService,
  runTelegramDoorOnce,
} from '@/backend/config/chat';
import * as Sentry from '@sentry/nextjs';

import { createPlanGate, createUsageService } from '@/backend/config/plans';
import { ACCOUNT_BLOCKED_SERVER_COPY } from '@/backend/services/chat/account-blocked-copy';
import { CHAT_THREAD_SERVER_COPY } from '@/backend/services/chat/chat-thread-copy';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import { logger } from '@/backend/shared/logger';
import { planRefusalResult } from '@/backend/middleware/http';
import { NO_STORE } from '@/backend/transport/cache-policy';
import {
  mapHandlerError,
  type BearerIdentity,
  type SessionIdentity,
} from '@/backend/transport/authenticated-handler';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult, toNextResponse, type HttpResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';
import { assistantOpening } from '@/backend/services/chat/assistant-opening';
import { tailTurnEvents } from '@/backend/services/chat/turn-event-tail';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import { ChatAgentTurnRequestSchema } from '@/backend/services/chat/chat-turn-request';
import { ChatError } from '@/backend/services/chat/chat-service';
import type { PdfPagePreview, PdfRotation } from '@/backend/services/chat/pdf-preview';
import { OWNED_ITEMS, USAGE_COUNTERS } from '@/shared/contracts/plans';
import { ASSISTANT_EVENTS } from '@/shared/contracts/plans.constants';
import {
  ChatAddParticipantsSchema,
  ChatForwardSchema,
  ChatMessageEditSchema,
  ChatMessageSendSchema,
  ChatReadSchema,
  ChatReportSchema,
  CreateGroupChatSchema,
  StartDirectChatSchema,
  CHAT_ATTACHMENT_BATCH_LIMIT,
  type ChatAssistantState,
  type ChatAttachmentQuota,
  type ChatConversationSummary,
  type ChatMessage,
  type ChatMessagePage,
  type ChatPreview,
  type ChatThread,
  type ChatThreadPage,
} from '@/shared/contracts/chat';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import { ChatLocationMapQuerySchema } from '@/shared/contracts/chat-location';
import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';
import { ASSISTANT_KEY_DEFAULT } from '@/shared/contracts/assistant-identity';
import {
  StartSpecialistThreadSchema,
  type TeamConnections,
  type TeamThreadStart,
} from '@/shared/contracts/team';
import {
  isKnownAssistantKey,
  UNKNOWN_ASSISTANT_KEY,
} from '@/backend/services/chat/assistant-identity-key';

/**
 * The chats surface: what the notifications page's second tab and `/chats/[id]`
 * read, and the six writes the thread can make.
 *
 * Every read is account-scoped, so each response declares `no-store` itself:
 * the session seam's header does not survive a handler that returns its own
 * result (the same reasoning as the notifications controller, #461).
 *
 * The controller stays thin on purpose. Consent, membership, the block check,
 * the edit window and the derived conversation status are the database's
 * (ADR-0113); `ChatService` composes the reads and names the refusals, and this
 * file only parses, calls once and shapes the answer.
 */

/**
 * A policy refusal answers with its own status; anything else is a 500.
 *
 * A plan refusal (`OwnedItemCapReachedError`, 402 + `owned_item_cap`) is an
 * `AppError` rather than a `ChatError`, and its sentence is the upgrade nudge —
 * so it keeps its own status and code instead of collapsing into the fallback.
 */
function chatFailure(fallback: string) {
  return (error: unknown): HttpResult => {
    if (error instanceof ChatError) {
      return jsonResult(
        error.status,
        { success: false, error: error.message },
        { headers: NO_STORE }
      );
    }
    const refusal = planRefusalResult(error);
    if (refusal) return { ...refusal, headers: NO_STORE };

    return jsonResult(500, { success: false, error: fallback }, { headers: NO_STORE });
  };
}

function firstIssue(error: { issues: { message: string }[] }): string {
  return error.issues[0]?.message ?? 'بيانات غير صالحة';
}

/** The panel's page size, mirrored by the client and clamped by the database. */
const THREAD_PAGE_SIZE = 50;

/**
 * The thread cursor is `(last_message_at, id)` as one opaque string. The `|`
 * separator cannot occur in either half, and an id is only read when a cursor
 * was actually sent — the first page asks for neither.
 */
function threadPage(search: URLSearchParams) {
  const requested = Number(search.get('limit'));
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), 100)
      : THREAD_PAGE_SIZE;
  const cursor = search.get('cursor');
  const split = cursor?.indexOf('|') ?? -1;
  return {
    limit,
    before: split > 0 ? cursor!.slice(0, split) : null,
    beforeId: split > 0 ? cursor!.slice(split + 1) || null : null,
  };
}

export async function listChatThreads(
  identity: SessionIdentity,
  search: URLSearchParams
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const { threads, nextCursor } = await createSupabaseChatService(supabase).listThreads(
        userId,
        threadPage(search)
      );
      return jsonResult(
        200,
        { success: true, threads, nextCursor } satisfies {
          success: true;
        } & ChatThreadPage,
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل المحادثات') }
  );
}

/**
 * The hub's archive (#2012): the same rows the tab hides, through the same
 * projection. Bounded, because the live cap bounds how many a member can hold.
 */
export async function listArchivedChatThreads(identity: SessionIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const { threads } = await createSupabaseChatService(supabase).listArchivedThreads(userId);
      return jsonResult(
        200,
        { success: true, threads } satisfies { success: true } & {
          threads: ChatConversationSummary[];
        },
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل المحادثات المؤرشفة') }
  );
}

/**
 * The chats badge's own read (#1803): a message sum and a conversation count,
 * from one aggregate, so the bell and the bar never open the list. `count` keeps
 * its old message meaning; the Chats tab draws `conversations` (ADR-0244).
 */
export async function getChatUnreadCount(identity: SessionIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { supabase } = identity;
      const { messages, conversations } =
        await createSupabaseChatService(supabase).chatUnreadTotals();
      return jsonResult(200, { count: messages, conversations }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر تحميل عدد المحادثات غير المقروءة') }
  );
}

export async function getChatThread(
  identity: SessionIdentity,
  id: string,
  withQuota = true
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const thread = await createSupabaseChatService(supabase).getThread(userId, id, {
        withQuota,
      });
      if (!thread)
        return jsonResult(
          404,
          { success: false, error: CHAT_THREAD_SERVER_COPY.notFound },
          { headers: NO_STORE }
        );
      return jsonResult(
        200,
        { success: true, thread } satisfies {
          success: true;
          thread: ChatThread;
        },
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل المحادثة') }
  );
}

/**
 * The composer's meters on their own (#2325). A thread open no longer carries
 * them, so the screen that stages a file asks here — one read on the screen that
 * needs it, and none on the screens that only read.
 */
export async function getChatAttachmentQuota(
  identity: SessionIdentity,
  id: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const quota = await createSupabaseChatService(supabase).getAttachmentQuota(userId, id);
      return jsonResult(
        200,
        { success: true, quota } satisfies {
          success: true;
          quota: ChatAttachmentQuota;
        },
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل مساحة المرفقات') }
  );
}

/**
 * Just the peer's last seen, for the header's 30-second poll (ADR 0212).
 *
 * A full thread refresh would stamp *our own* read watermark, so it cannot be
 * used as a display poll without turning a read into a write every 30 seconds.
 * The same membership check as `getChatThread` runs here: the service owns it.
 */
export async function getChatPresence(identity: SessionIdentity, id: string): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      // The poll reads a peer's watermark, not the composer's meters (#2325).
      const thread = await createSupabaseChatService(supabase).getThread(userId, id, {
        withQuota: false,
      });
      if (!thread)
        return jsonResult(
          404,
          { success: false, error: CHAT_THREAD_SERVER_COPY.notFound },
          { headers: NO_STORE }
        );

      const peer = (thread.participants ?? []).find((member) => member.userId !== userId)?.peer;
      return jsonResult(
        200,
        { success: true, lastSeenAt: peer?.lastSeenAt ?? null },
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل حالة الظهور') }
  );
}

export async function startChat(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = StartDirectChatSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      const result = await createSupabaseChatService(supabase).startDirect(
        userId,
        parsed.data.userId
      );

      // The `chats.dm.started` denominator (#1860). One row per conversation,
      // with the origin in the dedupe key so the next review can tell a profile
      // start from a picker start. Counting is best-effort: a ledger failure
      // must never turn a request the member just made into a refusal.
      try {
        await createUsageService().consume({ userId }, USAGE_COUNTERS.chatsDmStarted, {
          dedupeKey: `${parsed.data.origin}:${result.conversationId}`,
        });
      } catch (error) {
        logger.warn('Failed to record a member-to-member chat start', {
          error: String(error),
        });
      }

      return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر بدء المحادثة') }
  );
}

/**
 * A named group. The plan cap is asked here, before any row exists: the
 * pre-check is what answers the upgrade nudge, and the trigger on
 * `chat_conversations` is what makes the cap true for a caller that skips this
 * route entirely (#526, ADR-0113).
 */
export async function createChatGroup(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = CreateGroupChatSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      await createPlanGate().cap(userId, OWNED_ITEMS.chatGroups);

      const result = await createSupabaseChatService(supabase).startGroup(userId, parsed.data);
      return jsonResult(201, { success: true, ...result }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر إنشاء المجموعة') }
  );
}

/** Invite more members into a group the caller is active in. */
export async function addChatMembers(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = ChatAddParticipantsSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      const result = await createSupabaseChatService(supabase).addMembers(
        userId,
        id,
        parsed.data.memberIds
      );
      return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّرت دعوة الأعضاء') }
  );
}

export async function listChatMessages(
  identity: SessionIdentity,
  id: string,
  cursor: string | null,
  after: string | null = null,
  /**
   * Ask for the thread's header in the same answer (#2264). A cold open then
   * costs one request: the messages route is the only read it makes.
   */
  withThread = false,
  /** Ask for the composer's quota with that header; the site leaves it out (#2325). */
  withQuota = true
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      // A cursor is a timestamp the client echoes back; anything else is not a
      // thread read. `after` is new (#2262) and validated the same way `before`
      // is trusted today, so a malformed value is a page start, not a filter.
      const since = after && Number.isFinite(Date.parse(after)) ? after : null;
      const page = await createSupabaseChatService(supabase).listMessages(
        userId,
        id,
        cursor,
        since,
        withThread,
        withQuota
      );
      return jsonResult(
        200,
        { success: true, ...page } satisfies {
          success: true;
        } & ChatMessagePage,
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل الرسائل') }
  );
}

/**
 * One message's stored drawing (#2324). A thread page sends the marker, not the
 * SVG; the row that is about to draw it asks here, and RLS answers whether the
 * caller may see the thread it belongs to.
 */
export async function getChatMessageVisual(
  identity: SessionIdentity,
  messageId: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { supabase } = identity;
      const visual = await createSupabaseChatService(supabase).messageVisual(messageId);
      if (!visual) {
        return jsonResult(404, { success: false, error: 'الرسم غير موجود' }, { headers: NO_STORE });
      }
      return jsonResult(200, { success: true, visual }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر تحميل الرسم') }
  );
}

export async function sendChatMessage(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = ChatMessageSendSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      const message = await createSupabaseChatService(supabase).sendMessage(
        userId,
        id,
        parsed.data
      );
      return jsonResult(
        201,
        { success: true, message } satisfies {
          success: true;
          message: ChatMessage;
        },
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure(CHAT_THREAD_SERVER_COPY.sendFailed) }
  );
}

/**
 * Forward one or more settled messages to one or more conversations or agent
 * roles. The server owns the copy and its live link; the surface only picks
 * the targets, so a client cannot forge the original sender or source row.
 */
export async function forwardChatMessages(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = ChatForwardSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      const results = await createSupabaseChatService(supabase).forwardMessages(
        userId,
        parsed.data
      );
      return jsonResult(200, { success: true, results }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر تحويل الرسائل') }
  );
}

/**
 * The forward picker's directory search. A row carries the active direct
 * conversation when one exists, so a member with no accepted chat is drawn
 * disabled instead of failing after a pick.
 */
export async function searchForwardMembers(
  identity: SessionIdentity,
  query: string | null
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const members = await createSupabaseChatService(supabase).searchForwardMembers(
        userId,
        query ?? ''
      );
      return jsonResult(200, { success: true, members }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر البحث عن الأعضاء') }
  );
}

/**
 * The location card's map image (ADR-0267).
 *
 * A binary body cannot be an `HttpResult`, so this uses the streaming seam: the
 * identity is resolved once, membership is the service's check, and a refusal
 * is the same JSON envelope every other route answers. The image is never
 * shared-cached: a point belongs to one conversation, so only the member's own
 * browser keeps it.
 */
export async function getChatLocationMap(
  identity: SessionIdentity,
  req: NextRequest
): Promise<Response> {
  const { userId, supabase } = identity;
  const parsed = ChatLocationMapQuerySchema.safeParse({
    conversationId: req.nextUrl.searchParams.get('conversationId') ?? undefined,
    messageId: req.nextUrl.searchParams.get('messageId') ?? undefined,
    latitude: req.nextUrl.searchParams.get('latitude') ?? undefined,
    longitude: req.nextUrl.searchParams.get('longitude') ?? undefined,
    zoom: req.nextUrl.searchParams.get('zoom') ?? undefined,
  });
  if (!parsed.success) {
    return toNextResponse(
      jsonResult(400, { success: false, error: firstIssue(parsed.error) }, { headers: NO_STORE })
    );
  }

  try {
    const map = await createSupabaseChatService(supabase).locationMap(userId, parsed.data);
    return new Response(map.bytes as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': map.contentType,
        'Content-Length': String(map.bytes.byteLength),
        'Cache-Control': 'private, max-age=86400, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    const status = error instanceof ChatError ? error.status : 500;
    const message = error instanceof ChatError ? error.message : 'تعذّر تحميل الخريطة';
    return toNextResponse(
      jsonResult(status, { success: false, error: message }, { headers: NO_STORE })
    );
  }
}

export async function editChatMessage(
  identity: SessionIdentity,
  messageId: string,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = ChatMessageEditSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      const message = await createSupabaseChatService(supabase).editMessage(
        userId,
        messageId,
        parsed.data.body
      );
      return jsonResult(200, { success: true, message }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر تعديل الرسالة') }
  );
}

export async function deleteChatMessage(
  identity: SessionIdentity,
  messageId: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createSupabaseChatService(supabase).deleteMessage(userId, messageId);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر حذف الرسالة') }
  );
}

/**
 * One attachment's signed URL. The response is the only place the URL appears:
 * the object path is never sent to a client, and the URL expires in a minute,
 * so a copy taken from the response reads nothing by the time it is replayed.
 */
export async function getChatAttachment(
  identity: SessionIdentity,
  conversationId: string,
  attachmentId: string,
  download = false
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const file = await createSupabaseChatService(supabase).attachmentUrl(
        userId,
        conversationId,
        attachmentId,
        download
      );

      return jsonResult(
        200,
        { success: true, ...file } satisfies {
          success: true;
          url: string;
          fileName: string;
          mimeType: string;
          inline: boolean;
        },
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure(CHAT_THREAD_SERVER_COPY.downloadFailed) }
  );
}

/**
 * One page's attachment URLs, signed together (#2302). The single read above
 * stays for a chip's download and for a re-mint after a URL expires; this is
 * what a thread's first paint asks for, so ten pictures cost one request.
 */
export async function getChatAttachments(
  identity: SessionIdentity,
  conversationId: string,
  attachmentIds: string[]
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (attachmentIds.length === 0 || attachmentIds.length > CHAT_ATTACHMENT_BATCH_LIMIT) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' }, { headers: NO_STORE });
      }

      const files = await createSupabaseChatService(supabase).attachmentUrls(
        userId,
        conversationId,
        attachmentIds
      );
      return jsonResult(200, { success: true, files }, { headers: NO_STORE });
    },
    { mapError: chatFailure(CHAT_THREAD_SERVER_COPY.downloadFailed) }
  );
}

/** The viewer's document read: the same extractor a turn uses, under its caps. */
export async function getChatAttachmentText(
  identity: SessionIdentity,
  conversationId: string,
  attachmentId: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const reading = await createSupabaseChatService(supabase).attachmentText(
        userId,
        conversationId,
        attachmentId
      );
      return jsonResult(200, { success: true, ...reading }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر قراءة المستند') }
  );
}

function pdfPreviewResponse(preview: PdfPagePreview): Response {
  return new Response(preview.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': preview.contentType,
      'Content-Length': String(preview.bytes.byteLength),
      'Cache-Control': NO_STORE['Cache-Control'],
      'X-Content-Type-Options': 'nosniff',
      'X-Pdf-Pages': String(preview.pages),
      'X-Pdf-Page': String(preview.page),
    },
  });
}

function pdfPreviewFailure(error: unknown): Response {
  const status = error instanceof ChatError ? error.status : 500;
  const message = error instanceof ChatError ? error.message : 'تعذّر عرض هذا المستند';
  return toNextResponse(
    jsonResult(status, { success: false, error: message }, { headers: NO_STORE })
  );
}

/**
 * One page of a chat PDF as a server-rendered picture. A binary body cannot be
 * an `HttpResult`, so this uses the streaming seam like the location map:
 * identity is resolved once, membership is the service's check, and a refusal
 * is the same JSON envelope every other route answers.
 */
export async function getChatAttachmentPreview(
  identity: SessionIdentity,
  conversationId: string,
  attachmentId: string,
  page: number,
  rotation: PdfRotation = 0
): Promise<Response> {
  const { userId, supabase } = identity;
  try {
    const preview = await createSupabaseChatService(supabase).attachmentPreview(
      userId,
      conversationId,
      attachmentId,
      page,
      rotation
    );
    return pdfPreviewResponse(preview);
  } catch (error) {
    return pdfPreviewFailure(error);
  }
}

/** The same picture fallback for a generated PDF media descriptor. */
export async function getChatMediaPreview(
  identity: SessionIdentity,
  conversationId: string,
  storagePath: string,
  mimeType: string,
  page: number,
  rotation: PdfRotation = 0
): Promise<Response> {
  const { userId, supabase } = identity;
  try {
    const preview = await createSupabaseChatService(supabase).mediaPreview(
      userId,
      conversationId,
      storagePath,
      mimeType,
      page,
      rotation
    );
    return pdfPreviewResponse(preview);
  } catch (error) {
    return pdfPreviewFailure(error);
  }
}

/**
 * The bytes behind a member-paid media descriptor (ADR-0216). The message
 * stores this route, not a bucket path and never a vendor link; the route checks
 * membership and mints a one-minute URL on every read, so a reload draws the
 * same file without a token or a link that can die somewhere else.
 */
export async function getChatMedia(
  identity: SessionIdentity,
  conversationId: string,
  storagePath: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const url = await createSupabaseChatService(supabase).mediaUrl(
        userId,
        conversationId,
        storagePath
      );
      return { status: 302, redirect: url };
    },
    { mapError: chatFailure(CHAT_THREAD_SERVER_COPY.downloadFailed) }
  );
}

/**
 * The explicit download form of a generated media descriptor: the same
 * membership-checked signed URL as `getChatMedia`, but with an attachment
 * disposition and the display name, handed to the page as JSON so the native
 * shell can stream it without a browser or player handoff.
 */
export async function getChatMediaDownload(
  identity: SessionIdentity,
  conversationId: string,
  storagePath: string,
  name: string | null
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const url = await createSupabaseChatService(supabase).mediaUrl(
        userId,
        conversationId,
        storagePath,
        name
      );
      return jsonResult(200, { success: true, url }, { headers: NO_STORE });
    },
    { mapError: chatFailure(CHAT_THREAD_SERVER_COPY.downloadFailed) }
  );
}

/** The extractable words in a generated document (ADR-0216, extended). */
export async function getChatMediaText(
  identity: SessionIdentity,
  conversationId: string,
  storagePath: string,
  mimeType: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const reading = await createSupabaseChatService(supabase).mediaText(
        userId,
        conversationId,
        storagePath,
        mimeType
      );
      return jsonResult(200, { success: true, ...reading }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر قراءة المستند') }
  );
}

export async function respondToChat(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const answer = body.answer === 'accept' || body.answer === 'decline' ? body.answer : null;
      if (!answer) {
        return jsonResult(
          400,
          { success: false, error: 'الإجابة غير صالحة' },
          { headers: NO_STORE }
        );
      }

      await createSupabaseChatService(supabase).respond(userId, id, answer);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure(CHAT_THREAD_SERVER_COPY.requestFailed) }
  );
}

/** The requester takes a pending request back; it closes for both sides. */
export async function withdrawChat(
  identity: SessionIdentity,
  id: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createSupabaseChatService(supabase).withdraw(userId, id);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر إلغاء الطلب') }
  );
}

/** Ask again on a closed thread: the same conversation goes back to waiting. */
export async function requestChat(
  identity: SessionIdentity,
  id: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createSupabaseChatService(supabase).reopen(userId, id);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر إرسال الطلب') }
  );
}

export async function leaveChat(
  identity: SessionIdentity,
  id: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createSupabaseChatService(supabase).leave(userId, id);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر مغادرة المحادثة') }
  );
}

/**
 * Put a thread away, or bring it back (#2011). Archive is a column, never a
 * delete, so the thread and its messages stay; the list read hides it and the
 * specialist cap counts only live threads.
 */
export async function archiveChat(
  identity: SessionIdentity,
  id: string,
  headers: Headers
): Promise<HttpResult> {
  return setChatArchived(identity, id, true, headers);
}

export async function unarchiveChat(
  identity: SessionIdentity,
  id: string,
  headers: Headers
): Promise<HttpResult> {
  return setChatArchived(identity, id, false, headers);
}

async function setChatArchived(
  identity: SessionIdentity,
  id: string,
  archived: boolean,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createSupabaseChatService(supabase).setArchived(userId, id, archived);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure(archived ? 'تعذّر أرشفة المحادثة' : 'تعذّر استعادة المحادثة') }
  );
}

export async function markChatRead(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = ChatReadSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      await createSupabaseChatService(supabase).markRead(userId, id, parsed.data.at);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر تحديث حالة القراءة') }
  );
}

export async function reportChat(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = ChatReportSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) },
          { headers: NO_STORE }
        );
      }

      const reportId = await createSupabaseChatService(supabase).report(
        id,
        parsed.data.reason,
        parsed.data.reportedUserId ?? null
      );
      return jsonResult(200, { success: true, reportId }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر إرسال الإبلاغ') }
  );
}

export async function blockChatUser(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const blockedId = typeof body.userId === 'string' ? body.userId : null;
      if (!blockedId)
        return jsonResult(
          400,
          { success: false, error: 'معرِّف العضو مطلوب' },
          { headers: NO_STORE }
        );

      await createSupabaseChatService(supabase).block(userId, blockedId);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر حظر العضو') }
  );
}

export async function unblockChatUser(
  identity: SessionIdentity,
  id: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createSupabaseChatService(supabase).unblock(userId, id);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: chatFailure(ACCOUNT_BLOCKED_SERVER_COPY.unblockFailed) }
  );
}

export async function listBlockedChatUsers(identity: SessionIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const blocked = await createSupabaseChatService(supabase).listBlocked(userId);
      return jsonResult(200, { success: true, blocked }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر تحميل قائمة الحظر') }
  );
}

/** Members you can start a thread with — the "new chat" picker's search. */
export async function searchChatMembers(
  identity: SessionIdentity,
  query: string | null
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!query) return jsonResult(200, { success: true, members: [] }, { headers: NO_STORE });
      const members = await createSupabaseChatService(supabase).searchMembers(userId, query);
      return jsonResult(200, { success: true, members }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر البحث عن الأعضاء') }
  );
}

/** The pre-chat screen: the member a handle names, and the thread already open. */
export async function previewChat(
  identity: SessionIdentity,
  to: string | null
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const preview = await createSupabaseChatService(supabase).preview(userId, to ?? '');
      return jsonResult(
        200,
        { success: true, ...preview } satisfies { success: true } & ChatPreview,
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل بيانات العضو') }
  );
}

/**
 * The assistant (ADR-0113, #817).
 *
 * The thread is created on first open — one per member, no title — and the two
 * reads below say what the composer may do: whether a provider key exists, and
 * how much of today's allowance is left. Neither answer is an error when the
 * assistant is off or spent; the thread stays readable and the composer names
 * the state.
 */
export async function startChatAssistant(
  identity: SessionIdentity,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      // A POST opens the member's general thread; a specialist thread is
      // created from the hub's own route (#2012), never from this one.
      const result = await createSupabaseChatService(supabase).startAssistantThread(userId, null);
      return jsonResult(201, { success: true, ...result }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر فتح المحادثة مع نور') }
  );
}

/**
 * A new general-assistant thread with no message yet.
 *
 * The draft screen needs the id before it can upload the first message's files:
 * the bucket policy reads the conversation id from the object's first folder
 * (ADR-0242, amended). The empty row is invisible to both list reads and
 * excluded from the cap until a message lands, so an abandoned send leaves
 * nothing a member can reach.
 */
export async function createAssistantChat(
  identity: SessionIdentity,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const result = await createSupabaseChatService(supabase).createAssistantThread(userId, null);
      return jsonResult(201, { success: true, ...result }, { headers: NO_STORE });
    },
    { mapError: chatFailure('تعذّر بدء المحادثة مع نور') }
  );
}

/**
 * The hub's member half (#2328): the app ids this member has connected, which
 * the client merges into the static catalogue it already holds. `no-store`
 * because the answer is the member's own, and small enough that it does not
 * grow with the roster.
 */
export async function listTeamSpecialists(identity: SessionIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId } = identity;
      const connectedApps = await createSpecialistConnectionsService().list(userId);
      return jsonResult(
        200,
        { success: true, connectedApps } satisfies { success: true } & TeamConnections,
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل الفريق') }
  );
}

/**
 * A specialist thread (#2012). The general assistant keeps its own route, so
 * this one refuses `default` rather than becoming a second way to open it; a
 * key the deployment does not ship is a 400, not a thread that resolves to the
 * general assistant behind the member's back.
 */
export async function startSpecialistChat(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = StartSpecialistThreadSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: firstIssue(parsed.error) } satisfies TeamThreadStart,
          { headers: NO_STORE }
        );
      }

      const { specialistKey } = parsed.data;
      if (specialistKey === ASSISTANT_KEY_DEFAULT || !isKnownAssistantKey(specialistKey)) {
        return jsonResult(
          400,
          { success: false, error: UNKNOWN_ASSISTANT_KEY } satisfies TeamThreadStart,
          { headers: NO_STORE }
        );
      }

      const result = await createSupabaseChatService(supabase).startAssistantThread(
        userId,
        specialistKey
      );
      return jsonResult(201, { success: true, ...result } satisfies TeamThreadStart, {
        headers: NO_STORE,
      });
    },
    { mapError: chatFailure('تعذّر بدء المحادثة') }
  );
}

/**
 * What the assistant's composer needs before it draws: availability and meters.
 *
 * `opening` is asked for by a first screen, not by the meter's refresh after a
 * turn: it projects the tool registry and reads the member's own products, so
 * paying for it on every turn would be a second tax on the question. The same
 * read records `first_screen.shown` once, keyed by the client's event id.
 */
export async function getChatAssistant(
  identity: SessionIdentity,
  options: { opening?: boolean; eventId?: string } = {}
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const [state, threadId] = await Promise.all([
        createSupabaseChatAgentService(supabase).state(userId),
        options.opening
          ? createSupabaseChatService(supabase).assistantThreadId(userId)
          : Promise.resolve(undefined),
      ]);
      const opening = options.opening
        ? await assistantOpening(userId, supabase, createChatAgentToolsDeps(supabase))
        : undefined;

      if (options.opening && options.eventId) {
        await createUsageService().recordEvent({
          actionKey: ASSISTANT_EVENTS.firstScreenShown,
          userId,
          dedupeKey: options.eventId,
        });
      }

      return jsonResult(
        200,
        {
          success: true,
          ...state,
          ...(options.opening ? { threadId: threadId ?? null } : {}),
          ...(opening ? { opening } : {}),
        } satisfies { success: true } & ChatAssistantState,
        { headers: NO_STORE }
      );
    },
    { mapError: chatFailure('تعذّر تحميل حالة نور') }
  );
}

/**
 * Starting a turn is cheap: the question, the allowance and the row, then a 202
 * with the id the reader will subscribe to. Everything that can be refused at
 * once keeps its status and its one sentence; nothing here carries the answer.
 */
export async function startChatAgentTurn(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(async () => {
    const { userId, supabase } = identity;
    if (!isSameOrigin(headers)) {
      return forbidden();
    }

    const parsed = ChatAgentTurnRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResult(
        400,
        { success: false, error: firstIssue(parsed.error) },
        { headers: NO_STORE }
      );
    }

    try {
      const result = await createChatTurnStartService(supabase).start(userId, id, parsed.data);
      return jsonResult(202, { success: true, ...result }, { headers: NO_STORE });
    } catch (error) {
      return turnFailure(error);
    }
  });
}

/** A turn's refusals keep their status; anything else is the operator's fault. */
function turnFailure(error: unknown): HttpResult {
  if (error instanceof ChatAgentError) {
    return jsonResult(
      error.status,
      { success: false, error: error.message },
      { headers: NO_STORE }
    );
  }
  return chatFailure(FAILURE_SENTENCES.provider)(error);
}

/**
 * The reader's half (ADR-0233 decision 3).
 *
 * `Last-Event-ID` is the cursor; `?after=` is the first open that has none. The
 * route sends everything after the cursor, then tails until the turn settles.
 * A finished turn replays its tail and closes immediately, so a reopened thread
 * never sits on an empty stream. Closing the reader is not a cancellation: the
 * runner owns the turn and keeps writing to the buffer.
 */
export async function streamChatTurnEvents(
  identity: SessionIdentity,
  id: string,
  turnId: string,
  headers: Headers,
  afterParam?: string
): Promise<Response> {
  const { userId, supabase } = identity;
  const chats = createSupabaseChatService(supabase);
  const thread = await chats.getThread(userId, id);
  if (!thread) {
    return toNextResponse(
      jsonResult(
        404,
        { success: false, error: CHAT_THREAD_SERVER_COPY.notFound },
        { headers: NO_STORE }
      )
    );
  }

  const { events, turns, wake } = createChatTurnEventReader();
  const turn = await turns.findTurn(turnId, id);
  if (!turn) {
    return toNextResponse(
      jsonResult(404, { success: false, error: 'الدور غير موجود' }, { headers: NO_STORE })
    );
  }

  const cursorHeader = headers.get('last-event-id') ?? afterParam ?? '0';
  const cursor = Number.parseInt(cursorHeader, 10) || 0;
  const encoder = new TextEncoder();
  const streamWake = wake(turnId);
  const abort = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const frame of tailTurnEvents({
          turnId,
          cursor,
          events,
          wake: streamWake,
          signal: abort.signal,
          latestAnswer: async () => {
            const page = await chats.listMessages(userId, id, null);
            return [...page.messages].reverse().find((line) => line.senderKind === 'agent') ?? null;
          },
        })) {
          if (abort.signal.aborted) break;
          const idLine = frame.seq === undefined ? '' : `id: ${frame.seq}\n`;
          controller.enqueue(encoder.encode(`${idLine}data: ${JSON.stringify(frame.event)}\n\n`));
        }
        controller.close();
      } catch {
        try {
          controller.close();
        } catch {
          // The reader already went away.
        }
      } finally {
        streamWake.close();
      }
    },
    // The reader leaving is not a cancellation. Closing only releases this
    // response's wake channel; the runner still owns the turn until it settles.
    cancel() {
      abort.abort();
      streamWake.close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

/**
 * The cron door's verifier, for the route descriptors (#2470). The cron secret
 * is the one credential these sweeps accept; the seam owns the order and the
 * `401`, so the controllers below are only the work.
 */
export function authenticateCron(headers: Headers): BearerIdentity | null {
  return isCronAuthorized(headers) ? { userId: 'cron', userEmail: '' } : null;
}

/**
 * The worker: finishes a turn whose request is gone.
 *
 * Called by `wake_agent_turns()` through pg_cron, authenticated with `CRON_SECRET`
 * — the same secret Vercel's cron calls use. One turn per call, because a turn is
 * capped at 55 seconds and this function's ceiling is 60; a backlog drains one
 * wake a minute, which is exactly the case it exists for.
 */
export async function runChatAgentTurns(): Promise<HttpResult> {
  try {
    // The member Telegram door shares this wake (ADR 0301): stored updates
    // become turns and due outbox rows are sent before the turn drain. A door
    // failure is logged and never blocks the web turn queue.
    await runTelegramDoorOnce().catch((error: unknown) => {
      logger.warn('Telegram door wake failed', { error: String(error) });
    });
    // The worker is the owner of queued turns. This wake is only a safety net:
    // while the worker is down it drains one turn through the same runner, then
    // (when the queue is empty) retries a turn whose runner died mid-answer.
    const outcome = await createChatTurnRunnerService().runOnce();
    if (outcome !== 'idle') {
      return jsonResult(200, { success: true, outcome }, { headers: NO_STORE });
    }
    const result = await createChatAgentResumeService().run(1);
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    Sentry.captureException(error);
    return jsonResult(
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : 'تعذّر إكمال الدور',
      },
      { headers: NO_STORE }
    );
  }
}

/**
 * The motion worker: turns a queued drawing into one MP4 follow-up.
 *
 * Called by `wake_visual_renders()` through pg_cron, authenticated with
 * `CRON_SECRET` like every other sweep. One render per call, because a frame
 * pass plus the encode is bounded under this function's ceiling; a backlog
 * drains one wake a minute, which is exactly the case it exists for.
 */
export async function runVisualRenders(): Promise<HttpResult> {
  try {
    const result = await createVisualRenderService().run(1);
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    Sentry.captureException(error);
    return jsonResult(
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : 'تعذّر إنتاج الرسم المتحرك',
      },
      { headers: NO_STORE }
    );
  }
}

/**
 * The member's answer to a proposal (ADR-0113, #818).
 *
 * Confirming runs the write — on the member's own session, through the
 * product's own service — and answers the row as it now stands. A refusal is
 * not an HTTP failure: it is the `failed` row with the reason the card draws,
 * which is what makes a plan cap read as a sentence instead of a broken screen.
 * A replay (`already resolved`) is a 409, because the row is a record of one
 * resolution and the caller asked for a second.
 */
export async function confirmChatAgentAction(
  identity: SessionIdentity,
  id: string,
  actionId: string,
  ip: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const action = await createSupabaseChatAgentActionService(supabase).confirm(
        userId,
        id,
        actionId,
        { supabase, ip }
      );

      return jsonResult(
        200,
        {
          success: true,
          action,
          error: action.status === 'failed' ? reasonOf(action) : undefined,
        } satisfies {
          success: true;
          action: ChatAgentAction;
          error?: string;
        },
        { headers: NO_STORE }
      );
    },
    {
      mapError: (error) =>
        error instanceof ChatAgentError
          ? jsonResult(
              error.status,
              { success: false, error: error.message },
              { headers: NO_STORE }
            )
          : chatFailure('تعذّر تنفيذ الإجراء')(error),
    }
  );
}

/** Declining writes `rejected` and nothing else happens. */
export async function rejectChatAgentAction(
  identity: SessionIdentity,
  id: string,
  actionId: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const action = await createSupabaseChatAgentActionService(supabase).reject(
        userId,
        id,
        actionId
      );

      return jsonResult(
        200,
        { success: true, action } satisfies { success: true; action: ChatAgentAction },
        { headers: NO_STORE }
      );
    },
    {
      mapError: (error) =>
        error instanceof ChatAgentError
          ? jsonResult(
              error.status,
              { success: false, error: error.message },
              { headers: NO_STORE }
            )
          : chatFailure('تعذّر إلغاء الإجراء')(error),
    }
  );
}

function reasonOf(action: ChatAgentAction): string | undefined {
  const error = action.result?.error;
  return typeof error === 'string' ? error : undefined;
}

/**
 * The member's stop (ADR-0233 decision 3).
 *
 * Closing the tab is not a stop. This route is: it ends the turn with a visible
 * reason and leaves a terminal event for every reader that comes back.
 */
export async function stopChatAgentTurn(
  identity: SessionIdentity,
  id: string,
  turnId: string,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(async () => {
    const { userId, supabase } = identity;
    if (!isSameOrigin(headers)) {
      return forbidden();
    }
    const thread = await createSupabaseChatService(supabase).getThread(userId, id);
    if (!thread) {
      return jsonResult(
        404,
        { success: false, error: CHAT_THREAD_SERVER_COPY.notFound },
        { headers: NO_STORE }
      );
    }

    const { events, turns } = createChatTurnEventReader();
    const turn = await turns.findTurn(turnId, id);
    if (!turn) {
      return jsonResult(404, { success: false, error: 'الدور غير موجود' }, { headers: NO_STORE });
    }
    const stopped = await turns.cancelTurn(turnId, userId);
    if (stopped) {
      await events
        .append(turnId, { type: 'error', error: 'أوقف العضو الردّ.' })
        .catch(() => undefined);
    }
    return jsonResult(200, { success: true, stopped }, { headers: NO_STORE });
  });
}
