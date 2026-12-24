import { randomUUID } from 'node:crypto';

import { CHAT_THREAD_SERVER_COPY } from '@/backend/services/chat/chat-thread-copy';
import { CHAT_FORWARD_SERVER_COPY } from '@/backend/services/chat/chat-forward-copy';
import { CHAT_MEDIA_ROUTE, type ChatMedia } from '@/shared/contracts/chat-media';
import { chatMediaLocation } from '@/shared/contracts/chat-media-constants';
import {
  AgentThreadCapError,
  AgentThreadExistsError,
  ChatThreadFullError,
  DirectThreadExistsError,
  directPairKey,
} from '@/backend/shared/domain/chat';
import type {
  ChatRepository,
  ChatMessageRecord,
  ChatParticipantRecord,
  ChatThreadRow,
  ChatThreadsPageRequest,
  ChatUnreadTotals,
  InsertMessageInput,
} from '@/backend/repositories/chat/chat-repository';
import type { ChatAttachmentStorage } from '@/backend/repositories/chat/chat-attachment-storage';
import type { MemberProfile, PublicUser } from '@/shared/contracts/users';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import type { VisualSpec } from '@/shared/contracts/visual';
import {
  chatAttachmentIsDocument,
  chatAttachmentIsInlineImage,
  chatAttachmentIsPdf,
  CHAT_MESSAGE_PAGE_SIZE,
  chatTitle,
  normalizeChatBody,
  type ChatAttachment,
  type ChatAttachmentQuota,
  type ChatConversationSummary,
  type ChatForwardInput,
  type ChatForwardMember,
  type ChatForwardTargetInput,
  type ChatForwardTargetResult,
  type ChatLocation,
  type ChatMessage,
  type ChatMessageForward,
  type ChatMessagePage,
  type ChatMessageSendInput,
  type ChatPeer,
  type ChatParticipant,
  type ChatParticipantStatus,
  type ChatPreview,
  type ChatThread,
  type ChatThreadPage,
} from '@/shared/contracts/chat';
import type { ChatLocationMapQuery } from '@/shared/contracts/chat-location';
import {
  CHAT_ATTACHMENTS_SERVER_COPY,
  type ChatAttachmentsServerCopyStrings,
} from '@/backend/services/chat/chat-attachments-copy';
import { formatAttachmentSize } from '@/shared/format-attachment-size';
import {
  assistantThreadTitle,
  SPECIALIST_THREAD_FALLBACK_NAME,
} from '@/backend/services/chat/assistant-thread-title';
import {
  DocumentReadBusyError,
  DocumentReadError,
  readDocumentText,
  withDocumentSlot,
} from '@/backend/services/chat/document-text';
import {
  PDF_PREVIEW_CACHE_PAGES_MAX,
  PdfPreviewError,
  renderPdfPagePreview,
  type PdfPagePreview,
  type PdfRotation,
} from '@/backend/services/chat/pdf-preview';
import type { ChatPdfViewStorage } from '@/backend/repositories/chat/chat-pdf-view-storage';
import {
  normalizeChatLocation,
  type ChatLocationMap,
  type ChatLocationProvider,
} from '@/backend/services/chat/chat-location';

/** A display name for `Content-Disposition`: one printable leaf, never a path. */
function safeDownloadName(value: string, storagePath: string): string {
  const printable = Array.from(value)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('');
  const leaf = printable.split(/[\\/]/).pop()?.trim().slice(0, 160);
  if (leaf) return leaf;
  const fallback = storagePath.split('/').pop()?.trim();
  return fallback && fallback.length > 0 ? fallback : 'media';
}

/**
 * A refusal the surface can act on. `status` is the HTTP status the controller
 * answers, so a policy outcome (you are not in this thread) never reads as a
 * server failure.
 */
export class ChatError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ChatError';
  }
}

export interface ChatServiceDeps {
  users: {
    getById(id: string): Promise<PublicUser | null>;
    /** Carries `is_hidden`: the pre-chat screen must not open a hidden member. */
    getByUsername(username: string): Promise<MemberProfile | null>;
    getMany(ids: string[]): Promise<PublicUser[]>;
    search(query: string, limit: number): Promise<PublicUser[]>;
  };
  checkRateLimit(key: string, limit: number, windowMs: number): Promise<boolean>;
  /** The bucket the attachments live in: signing and removal only. */
  attachments: ChatAttachmentStorage;
  /**
   * Derived page pictures for PDF previews, when the deployment has the private
   * view bucket. Absent in a bare test or a deployment without the bucket: the
   * preview still renders on demand, just without the cache.
   */
  pdfViews?: ChatPdfViewStorage;
  /**
   * The location card's map and place name (ADR-0267). Absent without a key:
   * the point is still stored, and the card names its coordinates instead.
   */
  location?: ChatLocationProvider | null;
  /** Chosen names and faces, read once per list so each row names its own specialist. */
  identities?: {
    list(userId: string): Promise<Record<string, AssistantIdentity>>;
  };
  /**
   * The assistant's proposals, read on the caller's own session so RLS decides
   * which of them exist for this member (#818). Absent in a surface that has no
   * assistant — the thread then simply carries no cards.
   */
  actions?: {
    /**
     * The member is passed as well as the messages: a card that names one of
     * their connected apps resolves the app's name from that member's own
     * connections, and a stranger's thread never lends one.
     */
    listForMessages(userId: string, messageIds: string[]): Promise<ChatAgentAction[]>;
  };
  /**
   * The catalogue's lookup, used when a specialist thread's title is written and
   * when a row projects its mark and scope (#2013). A retired key resolves here
   * too (ADR-0232 decision 7), so an old thread keeps its name; the mark and
   * scope are optional because a test may inject only the name.
   */
  specialists?: {
    nameFor(key: string): {
      nameAr: string;
      retired: boolean;
      markVariant?: number;
      scope?: 'acts' | 'advises';
    } | null;
    /**
     * The sentence that refuses a new thread under this key, or `null` when it
     * may open (#2016). A coding entry needs the member's GitHub installation
     * (ADR-0219); the hub's card already links to the connect flow, and this is
     * the same rule enforced below the surface. Absent in a test and for any
     * entry that needs nothing.
     */
    canStart?(userId: string, key: string): Promise<string | null>;
  };
  /**
   * In-app notification producer (the request stage, ADR-0113). Wired to the
   * service-role producer because the `notifications` table grants INSERT to
   * `service_role` only; it never throws, so a request is never lost to a
   * delivery failure.
   */
  notify?: (input: {
    user_id: string;
    type: 'chat_request';
    title: string;
    body?: string;
    metadata?: Record<string, unknown>;
  }) => Promise<void>;
}

const PAGE_SIZE = CHAT_MESSAGE_PAGE_SIZE;

/** The Chats panel asks for one bounded page; the badge never uses this read. */
export const CHAT_THREAD_PAGE_SIZE = 50;

/** The database's quota refusal, and a policy refusal, as sentences. */
const QUOTA_EXCEEDED_CODE = '53400';
const POLICY_REFUSAL_CODE = '42501';

/**
 * A cap's refusal key names the sentence in the one copy source (#1805). The
 * status stays here — it is behaviour, not words — and the database's raise text
 * stays the key: the trigger's contract is unchanged.
 */
export type AttachmentRefusalKey = Exclude<keyof ChatAttachmentsServerCopyStrings, 'tooMany'>;

export const ATTACHMENT_REFUSALS: Record<string, { status: number; key: AttachmentRefusalKey }> = {
  'chat attachment file is too large': { status: 413, key: 'tooLarge' },
  'chat attachment daily allowance reached': { status: 429, key: 'today' },
  'chat attachment storage is full': { status: 409, key: 'total' },
  'chat attachment project storage is full': { status: 409, key: 'project' },
};

/**
 * The sentence for a refusal key, with `{size}` filled from the cap the server
 * actually enforces when the source asks for it. The composer's snapshot can be
 * older than that cap, so the number must be read now, not guessed here.
 */
export function attachmentRefusalSentence(key: AttachmentRefusalKey, fileBytes?: number): string {
  const sentence: string = CHAT_ATTACHMENTS_SERVER_COPY[key];
  return fileBytes === undefined
    ? sentence
    : sentence.replace('{size}', formatAttachmentSize(fileBytes));
}

/** A permanent refusal, not a retry: the object is gone or Storage never
 * recorded its size, so a replay would fail the same way (the outbox treats
 * 409 as "give up and say so"). It is a failed send, not a cap (#1077), and its
 * sentence is the composer's own fallback rather than an allowance. */
const UNKNOWN_SIZE_REFUSAL = { status: 409, sentence: CHAT_THREAD_SERVER_COPY.sendFailed };

function toPeer(user: PublicUser | undefined): ChatPeer | null {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    avatarUrl: user.avatar_url,
    verified: user.verified,
    lastSeenAt: user.last_seen_at ?? null,
    gender: user.gender ?? null,
  };
}

function toMessage(
  record: ChatMessageRecord,
  attachments: ChatAttachment[],
  replyTo: ChatMessage | null,
  forwarded: ChatMessageForward | null = null
): ChatMessage {
  return {
    id: record.id,
    conversationId: record.conversationId,
    senderId: record.senderId,
    senderKind: record.senderKind,
    body: record.body,
    replyToId: record.replyToId,
    editedAt: record.editedAt,
    deletedAt: record.deletedAt,
    createdAt: record.createdAt,
    clientId: record.clientId,
    attachments,
    replyTo,
    sources: record.sources ?? null,
    visual: record.visual ?? null,
    hasVisual: record.hasVisual ?? false,
    visualSize:
      record.visualWidth && record.visualHeight
        ? { width: record.visualWidth, height: record.visualHeight }
        : null,
    media: record.media ?? null,
    // The message's own point (ADR-0267). Without this line the row is stored
    // and read, and the bubble draws nothing: the record mapper is the only
    // place every read — the send's answer, a page, a reload — passes through.
    location: record.location ?? null,
    forwarded,
  };
}

/** Destination object path for one copied attachment, matching the uploader's shape. */
function forwardAttachmentPath(conversationId: string, fileName: string): string {
  const extension = /\.([a-zA-Z0-9]{1,10})$/.exec(fileName.trim())?.[1];
  return `${conversationId}/${randomUUID()}/file${extension ? `.${extension.toLowerCase()}` : ''}`;
}

const FORWARD_MEDIA_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/zip': 'zip',
};

function forwardMediaExtension(media: Pick<ChatMedia, 'fileName' | 'mimeType' | 'kind'>): string {
  const fromName = media.fileName?.trim().split('.').pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{1,10}$/.test(fromName)) return fromName;
  const fromMime =
    FORWARD_MEDIA_EXTENSIONS[media.mimeType.trim().toLowerCase().split(';')[0] ?? ''];
  if (fromMime) return fromMime;
  const subtype = media.mimeType.split('/')[1]?.split('+')[0]?.split(';')[0]?.toLowerCase() ?? '';
  if (/^[a-z0-9]{1,10}$/.test(subtype) && subtype !== 'octet-stream') return subtype;
  return media.kind === 'video'
    ? 'mp4'
    : media.kind === 'audio'
      ? 'mp3'
      : media.kind === 'image'
        ? 'png'
        : 'bin';
}

function forwardTargetId(target: ChatForwardTargetInput): string {
  return target.kind === 'conversation'
    ? `conversation:${target.conversationId}`
    : `agent:${target.specialistKey ?? 'general'}`;
}

/**
 * A declined group invite is not a thread the member can enter: the room stays
 * open for everyone else, and this side never agreed to be in it, so the list
 * does not draw a dead entry that never closes.
 */
function isPresentedThread(row: ChatThreadRow): boolean {
  return !(row.kind === 'group' && row.myStatus === 'declined');
}

/**
 * The roster, once the caller is known to be active in it (#2264). The draft
 * service reads a thread scope through the same rule, so a member who left a
 * thread cannot keep writing its draft.
 */
export async function assertChatMember(
  repo: ChatRepository,
  userId: string,
  conversationId: string
): Promise<ChatParticipantRecord[]> {
  const participants = await repo.findParticipants(conversationId);
  const me = participants.find((participant) => participant.userId === userId);
  if (!me || me.status !== 'active') {
    throw new ChatError(403, 'أنت لست عضواً في هذه المحادثة');
  }
  return participants;
}

/**
 * Chat's business rules, on top of what the database already refuses. The
 * database owns consent, membership, blocks and the edit window; this class
 * owns what the list and the thread *say*, and the two reads that need more
 * than one table (a roster, a counterpart's public profile).
 */
export class ChatService {
  constructor(
    private readonly repo: ChatRepository,
    private readonly deps: ChatServiceDeps
  ) {}

  /**
   * One page of the Chats tab. The extra row is the lookahead: a page that
   * filled completely without it has no next cursor, so a panel open costs one
   * read and a page step costs one more (#1803).
   */
  async listThreads(_userId: string, page?: ChatThreadsPageRequest): Promise<ChatThreadPage> {
    const limit = page?.limit ?? CHAT_THREAD_PAGE_SIZE;
    const rows = await this.repo.listThreads({
      limit: limit + 1,
      before: page?.before ?? null,
      beforeId: page?.beforeId ?? null,
    });
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const last = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && last ? `${last.lastMessageAt ?? '-infinity'}|${last.id}` : null;

    const identities =
      this.deps.identities && pageRows.some((row) => row.specialistKey)
        ? await this.deps.identities.list(_userId)
        : {};
    return { threads: await this.presentThreads(pageRows, identities), nextCursor };
  }

  /**
   * The hub's archive, through the same row projection as the tab (#2012).
   * There is no cursor: the archive is a shelf the member restores from, and
   * the cap bounds it at 200 live-plus-archived assistant threads, so one
   * bounded read is the whole list.
   */
  async listArchivedThreads(_userId: string, limit = 100): Promise<ChatThreadPage> {
    const rows = await this.repo.listArchivedThreads(limit);
    return { threads: await this.presentThreads(rows), nextCursor: null };
  }

  /** One row shape for both list reads: the tab and the hub cannot disagree. */
  private async presentThreads(
    rows: ChatThreadRow[],
    identities: Record<string, AssistantIdentity> = {}
  ): Promise<ChatConversationSummary[]> {
    const peers = await this.loadPeers(
      rows.map((row) => row.counterpartId).filter((id): id is string => Boolean(id))
    );

    return rows.filter(isPresentedThread).map((row) => this.presentThread(row, peers, identities));
  }

  /** One row of the list's projection, from a roster the caller already read. */
  private presentThread(
    row: ChatThreadRow,
    peers: ReadonlyMap<string, PublicUser>,
    identities: Record<string, AssistantIdentity> = {}
  ): ChatConversationSummary {
    // A group is named by its title, so its "counterpart" — whichever member
    // the list read happened to order first — is nobody's face.
    const counterpart =
      row.kind === 'direct' && row.counterpartId ? toPeer(peers.get(row.counterpartId)) : null;
    // The row's mark and scope are projected from the catalogue, never stored
    // twice (#2013). A key with no entry — retired and rolled back — leaves all
    // three null, which draws the assistant's own mark.
    const specialist = row.specialistKey
      ? (this.deps.specialists?.nameFor(row.specialistKey) ?? null)
      : null;
    // A specialist the member renamed is named by that choice everywhere; the
    // trailing ordinal stays so two chats with the same name differ.
    const chosen = row.specialistKey ? (identities[row.specialistKey]?.customName ?? null) : null;
    const ordinal = row.title?.match(/[\s—–-](\d+)$/)?.[1];

    return {
      id: row.id,
      kind: row.kind as ChatConversationSummary['kind'],
      status: row.status as ChatConversationSummary['status'],
      title: chosen
        ? `${chosen}${ordinal ? ` ${ordinal}` : ''}`
        : chatTitle({
            kind: row.kind as ChatConversationSummary['kind'],
            title: row.title,
            counterpart,
          }),
      specialistKey: row.specialistKey,
      // The member's chosen name wins; the catalogue name stays the fallback
      // for a specialist they never renamed.
      specialistName: chosen ?? specialist?.nameAr ?? null,
      specialistMarkVariant: specialist?.markVariant ?? null,
      specialistScope: specialist?.scope ?? null,
      turnPhase: row.turnPhase ?? null,
      archivedAt: row.archivedAt ?? null,
      counterpart,
      myStatus: row.myStatus as ChatParticipantStatus,
      // A files-only draft has no words to show; the kinds are what name it, so
      // the list draws «مسودَّة:» with the type icon and the count (#2419).
      myDraft:
        row.myDraftBody || (row.myDraftAttachmentMimeTypes?.length ?? 0) > 0
          ? {
              body: row.myDraftBody ?? '',
              attachmentMimeTypes: row.myDraftAttachmentMimeTypes ?? [],
            }
          : null,
      lastMessage: row.lastMessageCreatedAt
        ? {
            body: row.lastMessageBody,
            senderKind: row.lastMessageSenderKind ?? 'user',
            createdAt: row.lastMessageCreatedAt,
            hasAttachments: row.lastMessageHasAttachments,
            attachmentMimeTypes: row.lastMessageAttachmentMimeTypes ?? [],
            hasLocation: row.lastMessageHasLocation ?? false,
            hasVisual: row.lastMessageHasVisual ?? false,
          }
        : null,
      unreadCount: row.unreadCount,
      openActions: row.openActions,
      lastMessageAt: row.lastMessageAt,
      createdAt: row.createdAt,
    };
  }

  /** The tab badge's own aggregate: one read, never the list (#1803). */
  async chatUnreadTotals(): Promise<ChatUnreadTotals> {
    return this.repo.chatUnreadTotals();
  }

  /**
   * The member's existing general-assistant thread, or null before the first
   * message mints it. Opening the floating panel asks this read so a device
   * without the panel's snapshot still finds the conversation instead of
   * drawing the first screen over real history.
   */
  async assistantThreadId(userId: string): Promise<string | null> {
    return this.repo.findAgentThreadId(userId);
  }

  /**
   * One thread's header, roster and the caller's own rights in it.
   *
   * `withQuota` is off for the site's open read (#2325): the composer's meters
   * are a settings read plus the caller's stored bytes, and only the composer
   * needs them, so the screen asks the quota route when it stages a file. The
   * default keeps the field on the wire for the app, which still reads it here.
   */
  async getThread(
    userId: string,
    conversationId: string,
    { withQuota = true }: { withQuota?: boolean } = {}
  ): Promise<ChatThread | null> {
    return this.readThread(userId, conversationId, undefined, withQuota);
  }

  /**
   * The thread a turn is about to be written into, before its first line.
   *
   * A draft mints the conversation so its files have an upload path, and the
   * surface's read (`getThread`) presents only a chat with a visible message
   * (ADR-0242). The write that creates that first message is the one asking,
   * so this check reads the conversation and the caller's active membership
   * instead of the list projection. Archived threads and non-members are still
   * refused, and the caller only ever learns the kind.
   */
  async getThreadForTurn(userId: string, conversationId: string): Promise<{ kind: string } | null> {
    const conversation = await this.repo.findConversation(conversationId);
    if (!conversation || conversation.archivedAt) return null;

    const me = (await this.repo.findParticipants(conversationId)).find(
      (participant) => participant.userId === userId
    );
    if (me?.status !== 'active') return null;

    return { kind: conversation.kind };
  }

  /**
   * The composer's meters, asked for by the screen that stages files (#2325).
   * Membership is checked first, so a conversation the caller cannot see is a
   * refusal rather than an answer about their own storage.
   */
  async getAttachmentQuota(userId: string, conversationId: string): Promise<ChatAttachmentQuota> {
    await this.assertMember(userId, conversationId);
    return this.attachmentQuota();
  }

  /**
   * The header itself. `findThreadSummary` reads through the caller's own RLS,
   * so a thread they cannot see is `null` rather than a refusal; the page read
   * that asks for this header in the same answer (#2264) has already checked
   * membership, which is why the two share this body instead of one calling the
   * other through a second check.
   */
  private async readThread(
    userId: string,
    conversationId: string,
    known?: ChatParticipantRecord[],
    withQuota = true
  ): Promise<ChatThread | null> {
    /**
     * One row, by id. The thread's own projection is the list's, so the header
     * a member opens and the row they tapped cannot disagree; what changes is
     * the scope of the read — the list's per-row subqueries now answer for one
     * conversation instead of a thousand (#1033).
     */
    const summary = await this.repo.findThreadSummary(conversationId);
    if (!summary || !isPresentedThread(summary)) return null;

    // A renamed specialist is named by that choice in the header too, so the
    // one row reads the same identity record the list's page does.
    const identities =
      this.deps.identities && summary.specialistKey ? await this.deps.identities.list(userId) : {};

    // A block is a fact between two people. In a group the block still refuses
    // posting (the database's `chat_can_write` checks every peer), but it does
    // not close the thread, so the surface is not told it did.
    const counterpartId =
      summary.kind === 'direct' ? (summary.counterpartId ?? undefined) : undefined;

    // The roster, the block list and — when the caller asked — the attachment
    // allowance do not need each other: one round trip answers all of them, and
    // only the peers wait on the roster.
    const [participants, blockedIds, attachmentQuota] = await Promise.all([
      known ?? this.repo.findParticipants(conversationId),
      counterpartId ? this.repo.findBlockedIds(userId) : Promise.resolve([] as string[]),
      withQuota ? this.attachmentQuota() : Promise.resolve(null),
    ]);

    // The row's counterpart may be hidden from the roster (a peer who left),
    // and the list's projection still draws their face; answer from the union.
    const peerIds = [
      ...new Set([
        ...participants.map((participant) => participant.userId),
        ...(summary.counterpartId ? [summary.counterpartId] : []),
      ]),
    ];
    const peers = await this.loadPeers(peerIds);
    const me = participants.find((participant) => participant.userId === userId);
    const blockedByMe = counterpartId ? blockedIds.includes(counterpartId) : false;

    const roster: ChatParticipant[] = participants.map((participant) => ({
      userId: participant.userId,
      role: participant.role === 'owner' ? 'owner' : 'member',
      status: participant.status as ChatParticipant['status'],
      lastReadAt: participant.lastReadAt,
      joinedAt: participant.joinedAt,
      peer: toPeer(peers.get(participant.userId)),
    }));

    const presented = this.presentThread(summary, peers, identities);

    return {
      ...presented,
      participants: roster,
      me: roster.find((participant) => participant.userId === userId) ?? null,
      blockedByMe,
      canWrite: Boolean(me?.status === 'active' && presented.status === 'active'),
      ...(attachmentQuota ? { attachmentQuota } : {}),
    };
  }

  /**
   * The catalogue key an agent thread carries, archived or not (ADR-0232).
   *
   * The resumed turn reads this rather than the whole thread: `getThread`
   * excludes archived rows, and a thread archived while its turn was queued
   * must still pin the same body. The conversation read is RLS-scoped to the
   * caller, so a member only ever sees their own key.
   */
  async specialistKeyOf(conversationId: string): Promise<string | null> {
    const conversation = await this.repo.findConversation(conversationId);
    if (!conversation || conversation.kind !== 'agent') return null;
    return conversation.specialistKey ?? null;
  }

  /** One page of the thread, newest last, with its quotes and attachments. */
  async listMessages(
    userId: string,
    conversationId: string,
    before: string | null,
    /**
     * The live delta's floor (#2262): only what arrived after this `created_at`.
     * The answer has no older-page cursor, because it is merged into a thread
     * the client already holds; a delta long enough to fill a page is answered
     * as the newest page, so the client turns it into a full read rather than
     * drawing a gap.
     */
    after: string | null = null,
    /**
     * Ask for the header in the same answer (#2264). A cold open then costs one
     * request and one membership check: the roster this read already needs is
     * the one the header is built from.
     */
    withThread = false,
    /**
     * Ask for the composer's quota with the header (#2325). The site's open read
     * leaves it out and asks the quota route when a file is staged; the default
     * keeps the app's answer unchanged.
     */
    withQuota = true
  ): Promise<ChatMessagePage> {
    const roster = await this.assertMember(userId, conversationId);

    const page = await this.repo.findMessages(
      conversationId,
      after ? null : before,
      PAGE_SIZE + 1,
      after
    );
    const hasMore = page.length > PAGE_SIZE;
    const records = hasMore ? page.slice(0, PAGE_SIZE) : page;

    const messages = await this.hydrate(records);
    const actions = this.deps.actions
      ? await this.deps.actions.listForMessages(
          userId,
          records.map((record) => record.id)
        )
      : [];

    const answer: ChatMessagePage = {
      messages: messages.reverse(),
      nextCursor: after || !hasMore ? null : (records[records.length - 1]?.createdAt ?? null),
      actions,
    };
    if (!withThread) return answer;

    // The caller has already been proved a member, so the header is read
    // without the check `getThread` would repeat.
    return { ...answer, thread: await this.readThread(userId, conversationId, roster, withQuota) };
  }

  /**
   * A direct thread, or the one that already exists. The pair index is what
   * decides; a second attempt resolves to the first thread instead of failing,
   * because the member's intent was "open a chat with this person".
   *
   * The existing thread may be closed — declined, or withdrawn by either side.
   * Reaching it through the picker asks again on that same thread (the pair is
   * unique, so a new conversation is not available), and the other side is
   * told about the new request only when it actually reopened.
   */
  async startDirect(userId: string, peerId: string): Promise<{ conversationId: string }> {
    if (userId === peerId) {
      throw new ChatError(400, 'لا يمكنك بدء محادثة مع نفسك');
    }

    if (!(await this.deps.checkRateLimit(`chat-start:${userId}`, 20, 3600_000))) {
      throw new ChatError(429, 'تم تجاوز الحد: بدء المحادثات محدود بـ 20 محادثة في الساعة');
    }

    const peer = await this.deps.users.getById(peerId);
    if (!peer || !peer.verified) {
      throw new ChatError(404, 'العضو غير موجود');
    }

    const blocked = await this.repo.blockedAmong(userId, [peerId]);
    if (blocked.includes(peerId)) {
      throw new ChatError(403, 'أزل الحظر قبل بدء المحادثة');
    }

    const existing = await this.findDirectThread(userId, peerId);
    if (existing) {
      if (await this.repo.requestThread(existing)) {
        await this.notifyRequest(userId, peerId, existing);
      }
      return { conversationId: existing };
    }

    const conversation = await this.repo.createConversation({
      kind: 'direct',
      createdBy: userId,
      status: 'requested',
    });

    await this.repo.addParticipant({
      conversationId: conversation.id,
      userId,
      role: 'owner',
      status: 'active',
    });

    try {
      await this.repo.addParticipant({
        conversationId: conversation.id,
        userId: peerId,
        status: 'requested',
        invitedBy: userId,
      });
    } catch (error) {
      if (error instanceof DirectThreadExistsError) {
        const threadId = await this.findDirectThread(userId, peerId);
        if (threadId) return { conversationId: threadId };
      }
      throw error;
    }

    await this.notifyRequest(userId, peerId, conversation.id);

    return { conversationId: conversation.id };
  }

  /**
   * A named group: the creator is `owner` and active at once (the database opens
   * a group on its creator, not on consent from everyone else), and everyone
   * else is `invited` until they answer.
   *
   * The plan cap is the controller's pre-check with the upgrade nudge; the
   * trigger on `chat_conversations` is the enforcement, so this method does not
   * count anything. It does own the two rules the database cannot state: only
   * verified members are invited, and the creator is not one of them.
   */
  async startGroup(
    userId: string,
    input: { title: string; memberIds: string[] }
  ): Promise<{ conversationId: string }> {
    const memberIds = this.invitableIds(userId, input.memberIds);
    if (memberIds.length === 0) {
      throw new ChatError(400, 'أضف عضواً واحداً على الأقل');
    }

    if (!(await this.deps.checkRateLimit(`chat-start:${userId}`, 20, 3600_000))) {
      throw new ChatError(429, 'تم تجاوز الحد: بدء المحادثات محدود بـ 20 محادثة في الساعة');
    }

    await this.assertVerified(memberIds);

    const conversation = await this.repo.createConversation({
      kind: 'group',
      title: input.title,
      createdBy: userId,
      // A group is open while someone is in it; the invited rows join at their
      // own pace and the roster is what says so.
      status: 'active',
    });

    await this.repo.addParticipant({
      conversationId: conversation.id,
      userId,
      role: 'owner',
      status: 'active',
    });

    await this.inviteMembers(userId, conversation.id, input.title, memberIds);

    return { conversationId: conversation.id };
  }

  /**
   * Opens an assistant thread for the member (ADR-0113's amendment, #2008).
   * A null key is the general assistant: one per member, created on first
   * open, with no title of its own (`chatTitle` names it «نور»). Two opens can
   * race and the partial unique index decides which one creates the row: the
   * loser gets `23505`, reported as `AgentThreadExistsError`, and answers with
   * the winner's thread — read by creator, because the roster join would hide
   * a conversation whose participant row the winner has not written yet.
   *
   * A specialist key is a different thing: many threads may share it, each
   * titled once from the catalogue name plus a counter. The database's cap
   * refusal carries the plan's number, which becomes a sentence the surface
   * can answer with instead of a generic failure.
   */
  async startAssistantThread(
    userId: string,
    specialistKey: string | null
  ): Promise<{ conversationId: string }> {
    if (!specialistKey) {
      const existing = await this.repo.findAgentThreadId(userId);
      if (existing) {
        await this.repo.ensureOwnerParticipant(existing, userId);
        return { conversationId: existing };
      }
    }

    let title: string | null = null;
    if (specialistKey) {
      // The connection comes before the title, so a refused start writes no row
      // and counts no ordinal (#2016).
      const refusal = await this.deps.specialists?.canStart?.(userId, specialistKey);
      if (refusal) throw new ChatError(409, refusal);

      const entry = this.deps.specialists?.nameFor(specialistKey);
      const ordinal = (await this.repo.countAssistantThreads(userId, specialistKey)) + 1;
      title = assistantThreadTitle(entry?.nameAr ?? SPECIALIST_THREAD_FALLBACK_NAME, ordinal);
    }

    try {
      const conversation = await this.repo.createConversation({
        kind: 'agent',
        createdBy: userId,
        specialistKey,
        title,
        status: 'active',
      });

      await this.repo.addParticipant({
        conversationId: conversation.id,
        userId,
        role: 'owner',
        status: 'active',
      });

      return { conversationId: conversation.id };
    } catch (error) {
      if (error instanceof AgentThreadExistsError && !specialistKey) {
        const winner = await this.repo.findAgentThreadId(userId);
        // The winner's row was committed before the index saw it, so this is
        // unreachable unless it has since been deleted; report rather than
        // invent a thread the caller cannot read.
        if (!winner) throw error;

        await this.repo.ensureOwnerParticipant(winner, userId);
        return { conversationId: winner };
      }
      if (error instanceof AgentThreadCapError) {
        throw new ChatError(
          409,
          `بلغت المحادثات الحد الأقصى (${error.cap}). أرشف محادثة لتحرير مساحة.`
        );
      }
      throw error;
    }
  }

  /**
   * Always create a new assistant thread, including for the general assistant.
   *
   * `startAssistantThread` is the idempotent internal door a scheduled task
   * uses; a draft is the opposite — each sent first message is its own chat, so
   * the member can return to it from the Chats tab (ADR-0234's amendment).
   */
  async createAssistantThread(
    userId: string,
    specialistKey: string | null
  ): Promise<{ conversationId: string }> {
    let title: string | null = null;
    if (specialistKey) {
      const refusal = await this.deps.specialists?.canStart?.(userId, specialistKey);
      if (refusal) throw new ChatError(409, refusal);
      const entry = this.deps.specialists?.nameFor(specialistKey);
      const ordinal = (await this.repo.countAssistantThreads(userId, specialistKey)) + 1;
      title = assistantThreadTitle(entry?.nameAr ?? SPECIALIST_THREAD_FALLBACK_NAME, ordinal);
    }

    try {
      const conversation = await this.repo.createConversation({
        kind: 'agent',
        createdBy: userId,
        specialistKey,
        title,
        status: 'active',
      });
      await this.repo.addParticipant({
        conversationId: conversation.id,
        userId,
        role: 'owner',
        status: 'active',
      });
      return { conversationId: conversation.id };
    } catch (error) {
      if (error instanceof AgentThreadCapError) {
        throw new ChatError(
          409,
          `بلغت المحادثات الحد الأقصى (${error.cap}). أرشف محادثة لتحرير مساحة.`
        );
      }
      throw error;
    }
  }

  /**
   * Invite more members into a group the caller is active in. The roster is the
   * database's rule (`private.chat_may_add_participant`); this composes the
   * read the surface needs and names the one refusal that is a state — a full
   * room.
   *
   * Someone already in the roster is skipped rather than retried: an invite is
   * idempotent from the inviter's point of view, and the insert would answer a
   * unique violation that means "they are already here".
   */
  async addMembers(
    userId: string,
    conversationId: string,
    memberIds: string[]
  ): Promise<{ added: number }> {
    const conversation = await this.repo.findConversation(conversationId);
    if (!conversation || conversation.kind !== 'group') {
      throw new ChatError(404, CHAT_THREAD_SERVER_COPY.notFound);
    }

    const participants = await this.repo.findParticipants(conversationId);
    const me = participants.find((participant) => participant.userId === userId);
    if (me?.status !== 'active') {
      throw new ChatError(403, 'أنت لست عضواً في هذه المحادثة');
    }

    const present = new Set(participants.map((participant) => participant.userId));
    const targets = this.invitableIds(userId, memberIds).filter((id) => !present.has(id));
    if (targets.length === 0) {
      throw new ChatError(409, 'هؤلاء الأعضاء في المجموعة بالفعل');
    }

    if (!(await this.deps.checkRateLimit(`chat-invite:${userId}`, 60, 3600_000))) {
      throw new ChatError(429, 'تم تجاوز الحد: الدعوات محدودة بـ 60 دعوة في الساعة');
    }

    await this.assertVerified(targets);
    return {
      added: await this.inviteMembers(
        userId,
        conversationId,
        conversation.title ?? 'مجموعة',
        targets
      ),
    };
  }

  /** Answer a DM request or a group invite. */
  async respond(
    userId: string,
    conversationId: string,
    answer: 'accept' | 'decline'
  ): Promise<void> {
    const participants = await this.repo.findParticipants(conversationId);
    const me = participants.find((participant) => participant.userId === userId);

    if (!me || (me.status !== 'requested' && me.status !== 'invited')) {
      throw new ChatError(409, 'لا يوجد طلب بانتظارك في هذه المحادثة');
    }

    await this.repo.setParticipantStatus(
      conversationId,
      userId,
      answer === 'accept' ? 'active' : 'declined'
    );
  }

  /**
   * Leaving is a group exit. A direct thread is the pair, not a room: its exits
   * are decline or withdraw before acceptance and block after it, so a one-sided
   * `left` would strand the peer with a thread nobody can read and the leaver
   * with one they cannot reopen (#842). Read the kind before writing anything.
   */
  async leave(userId: string, conversationId: string): Promise<void> {
    const participants = await this.repo.findParticipants(conversationId);
    const me = participants.find((participant) => participant.userId === userId);
    if (!me || me.status !== 'active') {
      throw new ChatError(409, 'أنت لست عضواً في هذه المحادثة');
    }

    const conversation = await this.repo.findConversation(conversationId);
    if (conversation?.kind !== 'group') {
      throw new ChatError(409, 'لا يمكن مغادرة محادثة مباشرة');
    }

    await this.repo.setParticipantStatus(conversationId, userId, 'left');
  }

  /**
   * Take a pending request back. Both sides leave the roster, so the thread
   * disappears from the peer's inbox too rather than leaving them a request
   * nobody is waiting on; the pair can ask again through `startDirect`.
   */
  async withdraw(userId: string, conversationId: string): Promise<void> {
    const participants = await this.repo.findParticipants(conversationId);
    const me = participants.find((participant) => participant.userId === userId);
    const peer = participants.find((participant) => participant.userId !== userId);

    if (!me || me.status !== 'active') {
      throw new ChatError(403, 'لا يمكنك إلغاء طلب لم ترسله');
    }
    if (!peer || peer.status !== 'requested') {
      throw new ChatError(409, 'لم يعد هذا الطلب بانتظار رد');
    }

    await this.repo.withdrawRequest(conversationId);
  }

  /**
   * Ask again on a closed thread (declined or withdrawn). The pair is unique,
   * so this reopens the same conversation instead of opening a second one.
   */
  async reopen(userId: string, conversationId: string): Promise<void> {
    const conversation = await this.repo.findConversation(conversationId);
    if (!conversation || conversation.kind !== 'direct') {
      throw new ChatError(404, CHAT_THREAD_SERVER_COPY.notFound);
    }
    if (conversation.status !== 'declined' && conversation.status !== 'archived') {
      throw new ChatError(409, 'هذه المحادثة ليست مغلقة');
    }

    const peerId = await this.repo.findDirectPeer(conversationId);
    if (!peerId) {
      throw new ChatError(403, 'أنت لست عضواً في هذه المحادثة');
    }

    if (await this.repo.requestThread(conversationId)) {
      await this.notifyRequest(userId, peerId, conversationId);
    }
  }

  /**
   * Put a thread away, or bring it back (#2011).
   *
   * Archive is a column, never a delete: the messages, attachments, actions and
   * report evidence stay, and restoring only clears the stamp. The membership
   * check is the same one every write on a thread runs; the database repeats it
   * inside the security-definer function, because that write bypasses the
   * participant policy.
   */
  async setArchived(userId: string, conversationId: string, archived: boolean): Promise<void> {
    await this.assertMember(userId, conversationId);

    if (!(await this.repo.setThreadArchived(conversationId, archived))) {
      throw new ChatError(404, CHAT_THREAD_SERVER_COPY.notFound);
    }
  }

  /**
   * Post a line, and mark everything before it read for the writer.
   *
   * A line that arrives with a `clientId` is replay-safe (#1033): a retry after
   * a reconnect answers the message the first attempt stored, so the outbox can
   * push the same intent twice and the thread still holds one bubble.
   */
  async sendMessage(
    userId: string,
    conversationId: string,
    input: ChatMessageSendInput
  ): Promise<ChatMessage> {
    if (!(await this.deps.checkRateLimit(`chat-send:${userId}`, 120, 60_000))) {
      throw new ChatError(429, 'تم تجاوز الحد: الرسائل محدودة بـ 120 رسالة في الدقيقة');
    }

    const body = input.body ? normalizeChatBody(input.body) : null;
    if (!body && (input.attachments?.length ?? 0) === 0 && !input.location) {
      throw new ChatError(400, 'اكتب رسالة أو أرفق ملفاً');
    }

    const result = await this.repo.insertMessage({
      conversationId,
      senderId: userId,
      senderKind: 'user',
      body,
      replyToId: input.replyToId ?? null,
      clientId: input.clientId ?? null,
      location: input.location ? await this.describeLocation(input.location) : null,
      attachments: input.attachments,
    });

    if (result.attachmentFailure) {
      // The message is already a row. A bubble that claims files it does not
      // have is worse than a tombstone, so the failed send leaves the tombstone
      // the thread can explain and the composer shows the sentence (#815).
      await this.repo.tombstoneMessage(result.record.id);

      if (result.attachmentFailure.code === QUOTA_EXCEEDED_CODE) {
        const raise = result.attachmentFailure.message ?? '';
        const refusal = ATTACHMENT_REFUSALS[raise];
        if (refusal) {
          const fileBytes =
            refusal.key === 'tooLarge'
              ? (await this.repo.attachmentAllowance()).fileBytes
              : undefined;
          throw new ChatError(refusal.status, attachmentRefusalSentence(refusal.key, fileBytes));
        }
        // The recorder's own ten-minute bound, enforced on the stored object so
        // a declared size cannot get past it. A longer WAV is a voice note that
        // outgrew the transcription ceiling, not a storage refusal.
        if (raise === 'chat voice note is too long') {
          throw new ChatError(422, 'الرسالة الصوتية تتجاوز 10 دقائق');
        }
        // Not a cap: Storage never measured the object, so a replay would fail
        // the same way. Its sentence is the composer's failed-send fallback.
        if (raise === 'chat attachment size is unknown') {
          throw new ChatError(UNKNOWN_SIZE_REFUSAL.status, UNKNOWN_SIZE_REFUSAL.sentence);
        }
        throw new ChatError(409, 'مساحة المرفقات ممتلئة');
      }
      if (result.attachmentFailure.code === POLICY_REFUSAL_CODE) {
        throw new ChatError(403, 'لا يمكن إرفاق ملف في هذه الرسالة');
      }
      throw new ChatError(500, CHAT_THREAD_SERVER_COPY.sendFailed);
    }

    await this.repo.setLastRead(conversationId, userId, new Date().toISOString());

    const [message] = await this.hydrate([result.record]);
    if (!message) throw new ChatError(500, CHAT_THREAD_SERVER_COPY.sendFailed);
    return message;
  }

  /**
   * The point a message carries, as the card draws it: its coordinates, the
   * radius the device claimed, and the name this deployment's provider gives it.
   * A missing key or a failed lookup leaves the label null; the point is the
   * message, and a map service never gets to refuse it.
   */
  private async describeLocation(input: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
  }): Promise<ChatLocation> {
    const point = normalizeChatLocation(input);
    if (!this.deps.location) return point;
    const label = await this.deps.location
      .describe(point.latitude, point.longitude)
      .catch(() => null);
    return { ...point, label };
  }

  /**
   * One map image for a stored point or for the one a member is about to send
   * (ADR-0267). Membership is the boundary for both: the route is authenticated
   * and the caller must be an active member of the conversation, so it can never
   * be used as an open map proxy. A stored point is read from its message row,
   * never from the query, and a deleted line therefore has no map.
   */
  async locationMap(userId: string, query: ChatLocationMapQuery): Promise<ChatLocationMap> {
    await this.assertMember(userId, query.conversationId);
    if (!this.deps.location) {
      throw new ChatError(503, 'خرائط الموقع غير متاحة في هذه النسخة');
    }

    if (!(await this.deps.checkRateLimit(`chat-map:${userId}`, 120, 60_000))) {
      throw new ChatError(429, 'تم تجاوز الحد: الخرائط محدودة بـ 120 طلباً في الدقيقة');
    }

    let point: { latitude: number; longitude: number } | null = null;
    if (query.messageId) {
      const [record] = await this.repo.findMessagesByIds([query.messageId]);
      if (!record || record.conversationId !== query.conversationId || !record.location) {
        throw new ChatError(404, 'الموقع غير موجود');
      }
      point = record.location;
    } else if (query.latitude !== undefined && query.longitude !== undefined) {
      point = { latitude: query.latitude, longitude: query.longitude };
    }
    if (!point) throw new ChatError(400, 'النقطة غير محددة');

    try {
      return await this.deps.location.staticMap(point.latitude, point.longitude, query.zoom);
    } catch {
      throw new ChatError(502, 'تعذّر تحميل الخريطة');
    }
  }

  async editMessage(userId: string, messageId: string, body: string): Promise<ChatMessage> {
    const record = await this.repo.updateMessageBody(messageId, userId, normalizeChatBody(body));
    if (!record) {
      throw new ChatError(403, 'لا يمكن تعديل هذه الرسالة');
    }

    const [message] = await this.hydrate([record]);
    if (!message) throw new ChatError(500, 'تعذّر تعديل الرسالة');
    return message;
  }

  /**
   * A tombstone, not a delete: the thread keeps its shape. The database owns
   * who may remove a line (ADR-0113 amendment): either participant removes
   * anything in a direct or agent thread, while a group keeps the sender-only
   * rule. The only refusal here is "not yours to remove, unknown, or already
   * deleted".
   *
   * The rows go with the tombstone, and the objects are removed on the service
   * role: the RPC has already decided that this member may remove the message,
   * and the bucket's own delete policy is uploader-only. A failed object removal
   * is logged, and the daily sweep is the backstop (#1701).
   */
  async deleteMessage(_userId: string, messageId: string): Promise<void> {
    const attachments = await this.repo.findAttachments([messageId]);

    if (!(await this.repo.tombstoneMessage(messageId))) {
      throw new ChatError(403, 'لا يمكن حذف هذه الرسالة');
    }

    await this.deps.attachments.remove(attachments.map((attachment) => attachment.storagePath));
  }

  /**
   * One attachment's short-lived URL. Membership is the table's RLS (this reads
   * through the caller's client), and the object's own policy is the bucket's;
   * signing happens on the same session, so neither rule is bypassed. Anything
   * that is not a drawing-safe image is `Content-Disposition: attachment`, and
   * SVG, HTML and XML are files here, never something the browser renders.
   */
  async attachmentUrl(
    userId: string,
    conversationId: string,
    attachmentId: string,
    forceDownload = false
  ): Promise<{ url: string; fileName: string; mimeType: string; inline: boolean }> {
    await this.assertMember(userId, conversationId);

    const attachment = await this.repo.findAttachmentInConversation(conversationId, attachmentId);
    if (!attachment) throw new ChatError(404, 'المرفق غير موجود');

    const inline = !forceDownload && chatAttachmentIsInlineImage(attachment.mimeType);
    const url = await this.deps.attachments.signedUrl(
      attachment.storagePath,
      inline ? null : attachment.fileName
    );
    if (!url) throw new ChatError(502, CHAT_THREAD_SERVER_COPY.downloadFailed);

    return {
      url,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      inline,
    };
  }

  /**
   * The signed URLs for one page's attachments, in one answer (#2302).
   *
   * The thread's pictures used to be signed one at a time, on each picture's
   * mount, so ten of them meant ten requests before the first one could paint.
   * The page is one read here: membership is asserted once, the rows come back
   * under the same embedded RLS filter as the single read, and the URLs are
   * signed together. Ids that are not this thread's are simply absent — the
   * caller gets the files it may see, never an error about the ones it may not.
   */
  async attachmentUrls(
    userId: string,
    conversationId: string,
    attachmentIds: readonly string[]
  ): Promise<
    Array<{ id: string; url: string; fileName: string; mimeType: string; inline: boolean }>
  > {
    await this.assertMember(userId, conversationId);

    const attachments = await this.repo.findAttachmentsInConversation(conversationId, [
      ...new Set(attachmentIds),
    ]);
    const signed = await Promise.all(
      attachments.map(async (attachment) => {
        const inline = chatAttachmentIsInlineImage(attachment.mimeType);
        const url = await this.deps.attachments.signedUrl(
          attachment.storagePath,
          inline ? null : attachment.fileName
        );
        return url
          ? {
              id: attachment.id,
              url,
              fileName: attachment.fileName,
              mimeType: attachment.mimeType,
              inline,
            }
          : null;
      })
    );

    return signed.filter((file) => file !== null);
  }

  /**
   * The same words the assistant reads, for the in-app document viewer. The
   * viewer never reimplements a zip/xml reader on the client: it asks for the
   * extractor's output under the same bounded slot and byte ceilings, so a
   * zip bomb costs the viewer exactly what it costs a turn.
   */
  async attachmentText(
    userId: string,
    conversationId: string,
    attachmentId: string
  ): Promise<{ text: string; cut: string | null }> {
    await this.assertMember(userId, conversationId);

    const attachment = await this.repo.findAttachmentInConversation(conversationId, attachmentId);
    if (!attachment) throw new ChatError(404, 'المرفق غير موجود');
    if (!chatAttachmentIsDocument(attachment.mimeType)) {
      throw new ChatError(415, 'هذا الملف ليس مستنداً');
    }

    const deadline = Date.now() + 10_000;
    try {
      const reading = await withDocumentSlot(async () => {
        const bytes = await this.deps.attachments.download(attachment.storagePath);
        return bytes ? readDocumentText(bytes, attachment.mimeType) : null;
      }, deadline);

      if (!reading) return { text: '', cut: null };
      return reading;
    } catch (error) {
      if (error instanceof DocumentReadBusyError) {
        throw new ChatError(503, 'القارئ مشغول، حاول مرة أخرى');
      }
      if (error instanceof DocumentReadError) {
        throw new ChatError(422, 'تعذّر قراءة هذا المستند');
      }
      throw error;
    }
  }

  /**
   * The words inside a generated document, for the in-app viewer. Same membership
   * and path-prefix checks as `mediaUrl`, and the same bounded extractor every
   * uploaded document uses for `attachmentText`.
   */
  async mediaText(
    userId: string,
    conversationId: string,
    storagePath: string,
    mimeType: string
  ): Promise<{ text: string; cut: string | null }> {
    await this.assertMember(userId, conversationId);
    if (!storagePath.startsWith(`${conversationId}/`)) {
      throw new ChatError(404, 'الملف غير موجود');
    }
    if (!chatAttachmentIsDocument(mimeType)) {
      throw new ChatError(415, 'هذا الملف ليس مستنداً');
    }

    const deadline = Date.now() + 10_000;
    try {
      const reading = await withDocumentSlot(async () => {
        const bytes = await this.deps.attachments.download(storagePath);
        return bytes ? readDocumentText(bytes, mimeType) : null;
      }, deadline);
      if (!reading) return { text: '', cut: null };
      return reading;
    } catch (error) {
      if (error instanceof DocumentReadBusyError) {
        throw new ChatError(503, 'القارئ مشغول، حاول مرة أخرى');
      }
      if (error instanceof DocumentReadError) {
        throw new ChatError(422, 'تعذّر قراءة هذا المستند');
      }
      throw error;
    }
  }

  /**
   * One PDF page as a server-rendered picture, for the viewer's raster fallback.
   * Same membership check and shared document slot as the text read; only
   * `application/pdf` passes, so a mislabelled image never reaches PDF.js.
   */
  async attachmentPreview(
    userId: string,
    conversationId: string,
    attachmentId: string,
    pageNumber: number,
    rotation: PdfRotation = 0
  ): Promise<PdfPagePreview> {
    await this.assertMember(userId, conversationId);

    const attachment = await this.repo.findAttachmentInConversation(conversationId, attachmentId);
    if (!attachment) throw new ChatError(404, 'المرفق غير موجود');
    if (!chatAttachmentIsPdf(attachment.mimeType)) {
      throw new ChatError(415, 'هذا الملف ليس مستنداً');
    }

    return this.pdfPagePreview(
      () => this.deps.attachments.download(attachment.storagePath),
      attachment.storagePath,
      pageNumber,
      rotation
    );
  }

  /**
   * The same page picture for generated media: membership plus the stored path
   * pinned to its owning conversation, exactly like `mediaText`.
   */
  async mediaPreview(
    userId: string,
    conversationId: string,
    storagePath: string,
    mimeType: string,
    pageNumber: number,
    rotation: PdfRotation = 0
  ): Promise<PdfPagePreview> {
    await this.assertMember(userId, conversationId);
    if (!storagePath.startsWith(`${conversationId}/`)) {
      throw new ChatError(404, 'الملف غير موجود');
    }
    if (!chatAttachmentIsPdf(mimeType)) {
      throw new ChatError(415, 'هذا الملف ليس مستنداً');
    }

    return this.pdfPagePreview(
      () => this.deps.attachments.download(storagePath),
      storagePath,
      pageNumber,
      rotation
    );
  }

  private async pdfPagePreview(
    download: () => Promise<Uint8Array | null>,
    storagePath: string,
    pageNumber: number,
    rotation: PdfRotation
  ): Promise<PdfPagePreview> {
    const views = this.deps.pdfViews;
    const cacheable = Boolean(views) && pageNumber <= PDF_PREVIEW_CACHE_PAGES_MAX;
    if (views && cacheable) {
      try {
        const cached = await views.readPage(storagePath, pageNumber, rotation);
        if (cached) {
          const pages = (await views.readPageCount(storagePath)) ?? Math.max(pageNumber, 1);
          return { bytes: cached, contentType: 'image/png', page: pageNumber, pages };
        }
      } catch {
        // A cache read is an optimization: a storage failure falls through to
        // the live render rather than failing the document.
      }
    }

    const deadline = Date.now() + 10_000;
    try {
      const preview = await withDocumentSlot(async () => {
        const bytes = await download();
        if (!bytes) throw new ChatError(404, 'المرفق غير موجود');
        return renderPdfPagePreview(bytes, pageNumber, rotation);
      }, deadline);

      if (
        views &&
        cacheable &&
        pageNumber <= Math.min(preview.pages, PDF_PREVIEW_CACHE_PAGES_MAX)
      ) {
        await Promise.allSettled([
          views.writePage(storagePath, pageNumber, rotation, preview.bytes),
          views.writePageCount(storagePath, preview.pages),
        ]);
      }
      return preview;
    } catch (error) {
      if (error instanceof DocumentReadBusyError) {
        throw new ChatError(503, 'القارئ مشغول، حاول مرة أخرى');
      }
      if (error instanceof PdfPreviewError) {
        if (error.reason === 'page') throw new ChatError(400, 'رقم الصفحة غير صالح');
        if (error.reason === 'too-large') {
          throw new ChatError(413, 'الملف كبير جداً للمعاينة، نزّله لفتحه');
        }
        throw new ChatError(422, 'تعذّر عرض هذا المستند');
      }
      throw error;
    }
  }

  /**
   * One stored drawing, for the row about to draw it (#2324). The read runs on
   * the caller's own client, so RLS — not this method — decides who may see it:
   * a message in a thread the caller is not in finds nothing.
   */
  async messageVisual(messageId: string): Promise<VisualSpec | null> {
    return this.repo.findMessageVisual(messageId);
  }

  /**
   * A fresh signed URL for media a connected app generated (ADR-0216). The
   * descriptor in the message names this route, never the vendor and never a
   * storage path the browser could replay elsewhere; membership is checked on
   * every read through the caller's own session, and the path is pinned to the
   * conversation it came from. The signed URL lives a minute, so a copy taken
   * from the response is worthless by the time it is replayed.
   */
  async mediaUrl(
    userId: string,
    conversationId: string,
    storagePath: string,
    downloadName: string | null = null
  ): Promise<string> {
    await this.assertMember(userId, conversationId);
    if (!storagePath.startsWith(`${conversationId}/`)) {
      throw new ChatError(404, 'الملف غير موجود');
    }
    const url = await this.deps.attachments.signedUrl(
      storagePath,
      downloadName ? safeDownloadName(downloadName, storagePath) : null
    );
    if (!url) throw new ChatError(502, CHAT_THREAD_SERVER_COPY.downloadFailed);
    return url;
  }

  async markRead(userId: string, conversationId: string, at?: string): Promise<void> {
    await this.repo.setLastRead(conversationId, userId, at ?? new Date().toISOString());
  }

  async report(
    conversationId: string,
    reason: string,
    reportedUserId: string | null
  ): Promise<string> {
    return this.repo.reportConversation(conversationId, reason, reportedUserId);
  }

  async block(userId: string, blockedId: string): Promise<void> {
    if (userId === blockedId) throw new ChatError(400, 'لا يمكنك حظر نفسك');
    await this.repo.blockUser(userId, blockedId);
  }

  async unblock(userId: string, blockedId: string): Promise<void> {
    await this.repo.unblockUser(userId, blockedId);
  }

  /** Who the caller has blocked, with the directory's public face attached. */
  async listBlocked(userId: string): Promise<ChatPeer[]> {
    const ids = await this.repo.findBlockedIds(userId);
    if (ids.length === 0) return [];

    const users = await this.deps.users.getMany(ids);
    const byId = new Map(users.map((user) => [user.id, user]));
    return ids.flatMap((id) => {
      const peer = toPeer(byId.get(id));
      return peer ? [peer] : [];
    });
  }

  /**
   * The pre-chat screen's one read: the member a handle names, and the thread
   * this pair already has. Nothing is created here — the request is a separate,
   * deliberate click (`startDirect`).
   *
   * A closed thread still resolves to the pair, but only one the caller can
   * open: a withdrawal leaves both roster rows `left`, and the thread page reads
   * the list, so answering with that id would land the member on a 404. It
   * answers "no thread" instead and the request button reopens the same row.
   */
  async preview(userId: string, username: string): Promise<ChatPreview> {
    const handle = username.trim().replace(/^@+/, '').toLowerCase();
    if (!handle) throw new ChatError(400, 'معرِّف العضو مطلوب');

    const user = await this.deps.users.getByUsername(handle);
    // A hidden member is not in the directory (ADR-0127), so a hand-typed
    // handle must reach the same answer the picker gives: nobody.
    if (!user || !user.verified || user.is_hidden) throw new ChatError(404, 'العضو غير موجود');
    if (user.id === userId) throw new ChatError(400, 'لا يمكنك بدء محادثة مع نفسك');

    const peer = toPeer(user);
    if (!peer) throw new ChatError(404, 'العضو غير موجود');

    const conversationId = await this.findDirectThread(userId, user.id);
    if (!conversationId) return { peer, conversationId: null };

    const participants = await this.repo.findParticipants(conversationId);
    const me = participants.find((participant) => participant.userId === userId);
    return { peer, conversationId: me?.status === 'left' ? null : conversationId };
  }

  /**
   * Tell the other side a request is waiting. The producer is fail-safe: a
   * refused or failed notification never undoes the request itself.
   *
   * A group invite says so, because "wants to start a chat with you" reads as a
   * DM in an inbox that now holds both.
   */
  private async notifyRequest(
    fromUserId: string,
    toUserId: string,
    conversationId: string,
    groupTitle?: string
  ): Promise<void> {
    if (!this.deps.notify) return;

    const me = await this.deps.users.getById(fromUserId);
    const label = me?.name?.trim() || (me ? `@${me.username}` : 'عضو');

    await this.deps.notify({
      user_id: toUserId,
      type: 'chat_request',
      title: groupTitle ? 'دعوة إلى محادثة جماعية' : 'طلب محادثة',
      body: groupTitle
        ? `دعاك ${label} إلى محادثة جماعية «${groupTitle}»`
        : `${label} يريد بدء محادثة معك`,
      metadata: { conversationId },
    });
  }

  /** The ids a caller may invite: deduplicated, and never themselves. */
  private invitableIds(userId: string, memberIds: string[]): string[] {
    return [...new Set(memberIds)].filter((id) => id !== userId);
  }

  /**
   * A group is a room of members, so the invite list is the directory's own
   * ceiling: a verified handle only, exactly as a direct thread's counterpart.
   * The service role read is the one way to know, because `public.users` is not
   * readable by the caller's session.
   */
  private async assertVerified(memberIds: string[]): Promise<void> {
    const members = await this.deps.users.getMany(memberIds);
    const verified = new Set(
      members.filter((member) => member.verified).map((member) => member.id)
    );

    if (memberIds.some((id) => !verified.has(id))) {
      throw new ChatError(400, 'يمكن دعوة الأعضاء الموثَّقين فقط');
    }
  }

  /**
   * The invite itself: `invited`, never `active`, so the other side answers
   * before they read anything. A full room stops the loop and answers its own
   * sentence — the rows already written stay, because an invite that reached
   * someone is not undone by the one that did not.
   */
  private async inviteMembers(
    fromUserId: string,
    conversationId: string,
    groupTitle: string,
    memberIds: string[]
  ): Promise<number> {
    let added = 0;

    for (const memberId of memberIds) {
      try {
        await this.repo.addParticipant({
          conversationId,
          userId: memberId,
          status: 'invited',
          invitedBy: fromUserId,
        });
      } catch (error) {
        // The unique violation means the row is already there: idempotent.
        if (error instanceof DirectThreadExistsError) continue;
        if (error instanceof ChatThreadFullError) {
          throw new ChatError(409, 'بلغت المجموعة الحد الأقصى: 32 عضواً');
        }
        throw error;
      }

      added += 1;
      await this.notifyRequest(fromUserId, memberId, conversationId, groupTitle);
    }

    return added;
  }

  /**
   * Who you can start a thread with: verified members matching the term. The
   * caller never sees email or a private column — `PublicUser` is the
   * directory's own projection (ADR-0088).
   */
  async searchMembers(userId: string, query: string): Promise<ChatPeer[]> {
    const term = query.trim();
    if (term.length < 2) return [];

    if (!(await this.deps.checkRateLimit(`chat-search:${userId}`, 30, 60_000))) {
      throw new ChatError(429, 'تم تجاوز الحد: البحث محدود بـ 30 استعلاماً في الدقيقة');
    }

    const members = await this.deps.users.search(term, 10);
    return members
      .filter((member) => member.id !== userId)
      .map((member) => ({
        id: member.id,
        username: member.username,
        name: member.name,
        avatarUrl: member.avatar_url,
        verified: member.verified,
      }));
  }

  /**
   * The forward picker's directory search: the same verified members, each
   * paired with the active direct conversation it already has with the caller,
   * or null when forwarding to them must stay disabled until a chat exists.
   */
  async searchForwardMembers(userId: string, query: string): Promise<ChatForwardMember[]> {
    const members = await this.searchMembers(userId, query);
    if (members.length === 0) return [];

    const peerIds = members.map((member) => member.id);
    const [conversationByPeer, blockedIds] = await Promise.all([
      this.repo.resolveActiveDirectPeers(userId, peerIds),
      this.repo.blockedAmong(userId, peerIds),
    ]);
    const blocked = new Set(blockedIds);
    return members.map((member) => ({
      ...member,
      conversationId: blocked.has(member.id) ? null : (conversationByPeer.get(member.id) ?? null),
    }));
  }

  private async resolveForwardTarget(
    userId: string,
    target: ChatForwardTargetInput
  ): Promise<string> {
    if (target.kind === 'agent') {
      const key = target.specialistKey;
      if (key !== null) {
        const entry = this.deps.specialists?.nameFor(key);
        if (!entry || entry.retired) {
          throw new ChatError(404, CHAT_FORWARD_SERVER_COPY.serverUnknownAgent);
        }
      }
      const existing = await this.repo.findActiveAgentThreadId(userId, key);
      if (existing) return existing;
      const started = await this.startAssistantThread(userId, key);
      return started.conversationId;
    }

    const conversationId = target.conversationId;
    const conversation = await this.repo.findConversation(conversationId);
    if (!conversation || conversation.status !== 'active' || conversation.archivedAt) {
      throw new ChatError(409, CHAT_FORWARD_SERVER_COPY.serverTargetUnavailable);
    }
    const participants = await this.repo.findParticipants(conversationId);
    const me = participants.find((participant) => participant.userId === userId);
    if (!me || me.status !== 'active') {
      throw new ChatError(403, CHAT_FORWARD_SERVER_COPY.serverTargetUnavailable);
    }
    const peerIds = participants
      .filter((participant) => participant.userId !== userId && participant.status === 'active')
      .map((participant) => participant.userId);
    if (peerIds.length > 0) {
      const blocked = await this.repo.blockedAmong(userId, peerIds);
      if (blocked.length > 0) {
        throw new ChatError(403, CHAT_FORWARD_SERVER_COPY.serverBlocked);
      }
    }
    return conversationId;
  }

  /**
   * Copy generated media into the destination conversation so the recipient
   * reads our own route inside a thread they belong to. The bytes are fetched
   * on the caller's session, which already has read access to the source.
   */
  private async copyForwardMedia(
    conversationId: string,
    mediaList: ChatMedia[] | null,
    uploadedPaths: string[]
  ): Promise<ChatMedia[] | null> {
    if (!mediaList || mediaList.length === 0) return null;
    const copied: ChatMedia[] = [];
    for (const media of mediaList) {
      const location = chatMediaLocation(media.url);
      if (!location.path) {
        throw new ChatError(422, CHAT_FORWARD_SERVER_COPY.serverFileUnavailable);
      }
      const bytes = await this.deps.attachments.download(location.path);
      if (!bytes) {
        throw new ChatError(422, CHAT_FORWARD_SERVER_COPY.serverFileUnavailable);
      }
      const destinationPath = `${conversationId}/generated/${randomUUID()}.${forwardMediaExtension(
        media
      )}`;
      const uploaded = await this.deps.attachments.upload(destinationPath, bytes, media.mimeType);
      if (!uploaded) {
        throw new ChatError(409, CHAT_FORWARD_SERVER_COPY.serverFileFailed);
      }
      uploadedPaths.push(destinationPath);
      const query = new URLSearchParams({ conversationId, path: destinationPath });
      copied.push({
        ...media,
        url: `${CHAT_MEDIA_ROUTE}?${query.toString()}`,
        byteSize: bytes.byteLength,
      });
    }
    return copied;
  }

  /**
   * Forward selected settled messages to one or more targets. Each target is
   * independent: its files are copied before its rows are written, and a
   * failure there rolls that target's rows back and removes its copied objects.
   */
  async forwardMessages(
    userId: string,
    input: ChatForwardInput
  ): Promise<ChatForwardTargetResult[]> {
    if (!(await this.deps.checkRateLimit(`chat-forward:${userId}`, 60, 60_000))) {
      throw new ChatError(429, CHAT_FORWARD_SERVER_COPY.serverRateLimited);
    }

    await this.assertMember(userId, input.sourceConversationId);
    const messageIds = [...new Set(input.messageIds)];
    const found = await this.repo.findMessagesByIds(messageIds);
    const byId = new Map(
      found
        .filter(
          (record) => record.conversationId === input.sourceConversationId && !record.deletedAt
        )
        .map((record) => [record.id, record])
    );
    if (byId.size !== messageIds.length) {
      throw new ChatError(404, CHAT_FORWARD_SERVER_COPY.serverMessageNotFound);
    }
    const sources = messageIds
      .map((id) => byId.get(id))
      .filter((record): record is ChatMessageRecord => Boolean(record));
    if (sources.some((source) => source.senderKind === 'system' && !source.forwardedFromId)) {
      throw new ChatError(422, CHAT_FORWARD_SERVER_COPY.serverSystemMessage);
    }

    const sourceAttachments = await this.repo.findAttachments(sources.map((source) => source.id));
    const attachmentsByMessage = new Map<string, typeof sourceAttachments>();
    for (const attachment of sourceAttachments) {
      const list = attachmentsByMessage.get(attachment.messageId) ?? [];
      list.push(attachment);
      attachmentsByMessage.set(attachment.messageId, list);
    }

    const results: ChatForwardTargetResult[] = [];
    const resolved = new Set<string>();
    for (const target of input.targets) {
      const targetId = forwardTargetId(target);
      let conversationId: string | null = null;
      const sentIds: string[] = [];
      const uploadedPaths: string[] = [];
      try {
        conversationId = await this.resolveForwardTarget(userId, target);
        if (resolved.has(conversationId)) {
          results.push({ targetId, success: true, conversationId });
          continue;
        }
        resolved.add(conversationId);

        for (const source of sources) {
          const attachments: NonNullable<InsertMessageInput['attachments']> = [];
          for (const attachment of attachmentsByMessage.get(source.id) ?? []) {
            const bytes = await this.deps.attachments.download(attachment.storagePath);
            if (!bytes) {
              throw new ChatError(422, CHAT_FORWARD_SERVER_COPY.serverFileUnavailable);
            }
            const storagePath = forwardAttachmentPath(conversationId, attachment.fileName);
            const uploaded = await this.deps.attachments.upload(
              storagePath,
              bytes,
              attachment.mimeType
            );
            if (!uploaded) {
              throw new ChatError(409, CHAT_FORWARD_SERVER_COPY.serverFileFailed);
            }
            uploadedPaths.push(storagePath);
            attachments.push({
              storagePath,
              fileName: attachment.fileName,
              mimeType: attachment.mimeType,
              byteSize: attachment.byteSize,
              width: attachment.width,
              height: attachment.height,
              peaks: attachment.peaks,
            });
          }

          const media = await this.copyForwardMedia(
            conversationId,
            source.media ?? null,
            uploadedPaths
          );
          const inserted = await this.repo.insertForwardedMessage({
            conversationId,
            sourceMessageId: source.id,
            media,
            attachments,
          });
          if (inserted.attachmentFailure) {
            await this.repo.tombstoneMessage(inserted.record.id).catch(() => false);
            throw new ChatError(409, CHAT_FORWARD_SERVER_COPY.serverFileFailed);
          }
          sentIds.push(inserted.record.id);
        }

        results.push({ targetId, success: true, conversationId });
      } catch (error) {
        if (conversationId) resolved.delete(conversationId);
        if (sentIds.length > 0) {
          await Promise.all(sentIds.map((id) => this.repo.tombstoneMessage(id).catch(() => false)));
        }
        if (uploadedPaths.length > 0) await this.deps.attachments.remove(uploadedPaths);
        results.push({
          targetId,
          success: false,
          ...(conversationId ? { conversationId } : {}),
          error:
            error instanceof ChatError
              ? error.message
              : CHAT_FORWARD_SERVER_COPY.serverForwardFailed,
        });
      }
    }
    return results;
  }

  /**
   * The composer's meters, in one read: the file cap, today's remaining, the
   * caller's own remaining, and the project's. The server holds the numbers
   * (`app_settings`), so the Free-plan allowances can change without a deploy.
   */
  private async attachmentQuota(): Promise<ChatAttachmentQuota> {
    const allowance = await this.repo.attachmentAllowance();

    return {
      fileBytes: allowance.fileBytes,
      today: { usedBytes: allowance.todayUsedBytes, limitBytes: allowance.todayLimitBytes },
      total: { usedBytes: allowance.totalUsedBytes, limitBytes: allowance.totalLimitBytes },
      project: {
        usedBytes: allowance.projectUsedBytes,
        limitBytes: allowance.projectLimitBytes,
      },
    };
  }

  /**
   * The roster, once the caller is known to be active in it (#2264). Returning
   * it is what lets the header share the page read's roster instead of asking
   * the same table a second time; a caller that only needs the check ignores
   * the answer.
   */
  async assertMember(userId: string, conversationId: string): Promise<ChatParticipantRecord[]> {
    return assertChatMember(this.repo, userId, conversationId);
  }

  private async findDirectThread(userId: string, peerId: string): Promise<string | null> {
    return this.repo.findThreadIdByDirectKey(directPairKey(userId, peerId));
  }

  private async loadPeers(ids: string[]): Promise<Map<string, PublicUser>> {
    const users = await this.deps.users.getMany(ids);
    return new Map(users.map((user) => [user.id, user]));
  }

  /** Attaches and quotes for a page, in two reads rather than two per row. */
  private async hydrate(records: ChatMessageRecord[]): Promise<ChatMessage[]> {
    if (records.length === 0) return [];

    const attachmentRecords = await this.repo.findAttachments(records.map((record) => record.id));
    const attachmentsByMessage = new Map<string, ChatAttachment[]>();
    for (const attachment of attachmentRecords) {
      const list = attachmentsByMessage.get(attachment.messageId) ?? [];
      list.push({
        id: attachment.id,
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        byteSize: attachment.byteSize,
        width: attachment.width,
        height: attachment.height,
        peaks: attachment.peaks,
      });
      attachmentsByMessage.set(attachment.messageId, list);
    }

    const replyIds = [
      ...new Set(
        records.map((record) => record.replyToId).filter((id): id is string => Boolean(id))
      ),
    ];
    const quoted = await this.repo.findMessagesByIds(replyIds);
    const quotes = new Map(quoted.map((record) => [record.id, record]));

    const forwardSenderIds = [
      ...new Set(
        records
          .map((record) => record.forwardedFromUserId)
          .filter((id): id is string => Boolean(id))
      ),
    ];
    const forwardPeers =
      forwardSenderIds.length > 0
        ? await this.loadPeers(forwardSenderIds)
        : new Map<string, PublicUser>();

    return records.map((record) => {
      const quote = record.replyToId ? quotes.get(record.replyToId) : undefined;
      // A reply to a vanished line keeps its `replyToId` but carries no quote:
      // the tombstone is not sent to the client in any shape.
      const liveQuote = quote && !quote.deletedAt ? quote : null;
      const forwarded: ChatMessageForward | null =
        record.forwardedFromId && record.forwardedFromKind
          ? {
              messageId: record.forwardedFromId,
              senderKind: record.forwardedFromKind,
              sender:
                record.forwardedFromKind === 'user' && record.forwardedFromUserId
                  ? toPeer(forwardPeers.get(record.forwardedFromUserId))
                  : null,
              specialistKey: record.forwardedSpecialistKey ?? null,
              specialistRole: record.forwardedSpecialistKey
                ? (this.deps.specialists?.nameFor(record.forwardedSpecialistKey)?.nameAr ??
                  record.forwardedSpecialistKey)
                : null,
            }
          : null;
      return toMessage(
        record,
        attachmentsByMessage.get(record.id) ?? [],
        liveQuote ? toMessage(liveQuote, [], null) : null,
        forwarded
      );
    });
  }
}
