import type { ChatLocation, ChatSenderKind } from '@/shared/contracts/chat';
import type { WebSource } from '@/shared/contracts/web-search';
import type { VisualSpec } from '@/shared/contracts/visual';
import type { ChatMedia } from '@/shared/contracts/chat-media';

/**
 * What the Chats tab reads. One row per conversation, already carrying the
 * last line and the unread count, because `list_chat_threads()` resolves them
 * in the database (ADR-0113) instead of one query per thread.
 */
export interface ChatThreadRow {
  id: string;
  kind: string;
  title: string | null;
  /** A catalogue key; null is the general assistant. Optional for an older
   * fixture row; the repository always projects it (#2008). */
  specialistKey?: string | null;
  /**
   * The server's own turn phase for this thread (#2011), from the conversation
   * row the durable turn projects. `waiting` is queued, `running` is being
   * answered, null is idle. Optional for a fixture row that predates it.
   */
  turnPhase?: 'waiting' | 'running' | null;
  /** Null while the thread is live; set when it was put away (#2008). */
  archivedAt?: string | null;
  status: string;
  createdAt: string;
  lastMessageAt: string | null;
  unreadCount: number;
  /** Proposals still waiting for the member, from the thread's own action rows. */
  openActions: number;
  lastMessageBody: string | null;
  lastMessageSenderKind: ChatSenderKind | null;
  lastMessageCreatedAt: string | null;
  lastMessageHasAttachments: boolean;
  /**
   * The last message's attachments' MIME types. Optional for a fixture row
   * that predates the list preview; the RPC always projects it.
   */
  lastMessageAttachmentMimeTypes?: string[] | null;
  /** True when the last message carries a shared point. */
  lastMessageHasLocation?: boolean;
  /** True when the last message is the assistant's own drawing. */
  lastMessageHasVisual?: boolean;
  /** The caller's own unsent words, when the server holds a draft. */
  myDraftBody?: string | null;
  /**
   * The staged files' kinds, so a files-only draft can be drawn as one. Optional
   * for the reads that do not project the draft, and for a fixture row written
   * before drafts held files (#2419).
   */
  myDraftAttachmentMimeTypes?: string[] | null;
  counterpartId: string | null;
  myStatus: string;
  myRole: string;
  myLastReadAt: string | null;
}

/**
 * The badge's two numbers, in one read (#1803, ADR-0244): every unread message,
 * and how many conversations hold at least one. The bar's Chats slot draws the
 * second; the per-thread rows keep the first.
 */
export interface ChatUnreadTotals {
  messages: number;
  conversations: number;
}

export interface ChatConversationRecord {
  id: string;
  kind: string;
  title: string | null;
  /** The repository always projects both; optional for rows written by an
   * older test fixture that predates the thread columns (#2008). */
  specialistKey?: string | null;
  status: string;
  createdBy: string;
  lastMessageAt: string | null;
  /** Null while the thread is live; set when it is put away (#2008). */
  archivedAt?: string | null;
  createdAt: string;
}

export interface ChatParticipantRecord {
  conversationId: string;
  userId: string;
  role: string;
  status: string;
  lastReadAt: string | null;
  joinedAt: string | null;
}

export interface ChatMessageRecord {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderKind: ChatSenderKind;
  body: string | null;
  replyToId: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  /** The writer's own id for the line (#1033); null for one the server named. */
  clientId: string | null;
  /** What the assistant read on the web before this line (ADR-0206). */
  sources?: WebSource[] | null;
  /** A model-written drawing the page turns into a PNG (ADR-0215). */
  visual?: VisualSpec | null;
  /** Whether the row carries a drawing, fetched only when it is drawn (#2324). */
  hasVisual?: boolean;
  /** The drawing's intrinsic box, so its row can reserve its space (#2324). */
  visualWidth?: number | null;
  visualHeight?: number | null;
  /** Generated media stored in our bucket (ADR-0216, extended). */
  media?: ChatMedia[] | null;
  /** The point the sender shared (ADR-0267). */
  location?: ChatLocation | null;
  /** Live-linked forward metadata, when this row is a forwarded copy. */
  forwardedFromId?: string | null;
  forwardedFromKind?: 'user' | 'agent' | null;
  forwardedFromUserId?: string | null;
  forwardedSpecialistKey?: string | null;
}

export interface ChatAttachmentRecord {
  id: string;
  messageId: string;
  uploaderId: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  /** A picture's real box, read from its header at upload (#2326); null when unknown. */
  width?: number | null;
  height?: number | null;
  /** The clip's stored shape, 0-100 per bar; null when it has none. */
  peaks?: number[] | null;
}

export interface CreateConversationInput {
  kind: 'direct' | 'group' | 'agent';
  title?: string | null;
  /** Only an agent thread carries one; null is the general assistant. */
  specialistKey?: string | null;
  createdBy: string;
  status: 'requested' | 'active';
}

export interface AddParticipantInput {
  conversationId: string;
  userId: string;
  role?: 'owner' | 'member';
  status?: 'requested' | 'invited' | 'active';
  invitedBy?: string | null;
}

export interface InsertMessageInput {
  conversationId: string;
  senderId: string | null;
  senderKind: ChatSenderKind;
  body: string | null;
  replyToId?: string | null;
  /**
   * The id the writer minted for this line (#1033). Present makes the insert a
   * replay-safe write: a second insert with the same `(senderId, clientId)`
   * answers the first row instead of creating one.
   */
  clientId?: string | null;
  /** The assistant's evidence, written only on its own rows (ADR-0206). */
  sources?: WebSource[] | null;
  /** A model-written drawing, written only on the assistant's rows (ADR-0215). */
  visual?: VisualSpec | null;
  /** Connected tools' generated files, written only on the assistant's rows (ADR-0216). */
  media?: ChatMedia[] | null;
  /** The point the sender shared, label already resolved (ADR-0267). */
  location?: ChatLocation | null;
  attachments?: {
    storagePath: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
    /** The picture's box, so its row can reserve it (#2326). */
    width?: number | null;
    height?: number | null;
    peaks?: number[] | null;
  }[];
}

export interface InsertForwardedMessageInput {
  conversationId: string;
  sourceMessageId: string;
  /** Rewritten descriptors for generated media copied into the destination. */
  media?: ChatMedia[] | null;
  attachments?: InsertMessageInput['attachments'];
}

/**
 * A message is written before its attachment rows, so a refusal in that second
 * write cannot roll the first one back. The repository reports it instead of
 * throwing: the service decides what the thread should show (a tombstone) and
 * which sentence the composer answers with.
 */
export interface InsertMessageResult {
  record: ChatMessageRecord;
  /** `null` when the message carried no files, or they all landed. */
  attachmentFailure: { code: string | null; message: string | null } | null;
}

/** The server's attachment allowances, as the composer reads them. */
export interface ChatAttachmentAllowanceRecord {
  fileBytes: number;
  todayUsedBytes: number;
  todayLimitBytes: number;
  totalUsedBytes: number;
  totalLimitBytes: number;
  projectUsedBytes: number;
  projectLimitBytes: number;
}

/**
 * Data access for the chat tables. Nothing here decides a policy: the database
 * holds the rules (RLS, the derived conversation status, the block check) and
 * this interface only speaks the rows to them.
 */
/** The keyset a page of threads starts after. Null is the first page. */
export interface ChatThreadsPageRequest {
  limit: number;
  before: string | null;
  beforeId: string | null;
}

export interface ChatRepository {
  listThreads(page?: ChatThreadsPageRequest): Promise<ChatThreadRow[]>;
  /**
   * One conversation's row, by id: the same projection the list answers, for a
   * thread that is opened rather than listed. Reading the list and finding one
   * row in it made every open pay for the whole page's subqueries.
   */
  findThreadSummary(conversationId: string): Promise<ChatThreadRow | null>;
  /**
   * The member's archived threads, newest archive first (#2012). The same row
   * shape as the live list, through the same participant rules and the same
   * last-line projection, because the hub and the tab must not disagree.
   */
  listArchivedThreads(limit?: number): Promise<ChatThreadRow[]>;
  /** The badge's one aggregate, without the list's per-row projection (#1803). */
  chatUnreadTotals(): Promise<ChatUnreadTotals>;
  /**
   * Puts a thread away or restores it (#2011). Archive is a column, never a
   * delete, so the messages, attachments and actions stay; `false` means the
   * conversation is gone (or not the caller's, which the database refuses).
   */
  setThreadArchived(conversationId: string, archived: boolean): Promise<boolean>;
  findConversation(id: string): Promise<ChatConversationRecord | null>;
  findParticipants(conversationId: string): Promise<ChatParticipantRecord[]>;
  /**
   * The other side of a direct thread, as an id and nothing else (#888). The
   * roster policy hides a peer's row from a member who left, so a reopen that
   * asked `findParticipants` for it answered with the caller's row alone.
   */
  findDirectPeer(conversationId: string): Promise<string | null>;
  findThreadIdByDirectKey(key: string): Promise<string | null>;
  /**
   * Every candidate peer's active, unarchived direct conversation with the
   * viewer in one read. A peer is present only when both roster rows are
   * active; blocking is checked once by the caller through `blockedAmong`.
   */
  resolveActiveDirectPeers(viewerId: string, peerIds: string[]): Promise<Map<string, string>>;
  /**
   * The member's assistant thread, read by creator rather than through the
   * roster (#890). A create that loses the one-thread race may find the winner's
   * conversation before its participant row exists, and `listThreads` joins the
   * roster — so that thread would otherwise be invisible.
   */
  findAgentThreadId(userId: string): Promise<string | null>;
  /**
   * The member's newest active, unarchived thread for one assistant role; null
   * is a new general assistant or a specialist not opened yet. A null key is
   * the general assistant.
   */
  findActiveAgentThreadId(userId: string, specialistKey: string | null): Promise<string | null>;
  /**
   * Threads already opened under one key, archived ones included: the title's
   * counter is written once, so a restored thread never gets a second number.
   */
  countAssistantThreads(userId: string, specialistKey: string): Promise<number>;
  createConversation(input: CreateConversationInput): Promise<ChatConversationRecord>;
  addParticipant(input: AddParticipantInput): Promise<void>;
  /**
   * The owner's own roster row, written only when it is missing (#890). A
   * second insert would trip the primary key, so the row that already exists is
   * an outcome, not a conflict.
   */
  ensureOwnerParticipant(conversationId: string, userId: string): Promise<void>;
  setParticipantStatus(
    conversationId: string,
    userId: string,
    status: 'active' | 'declined' | 'left'
  ): Promise<void>;
  setLastRead(conversationId: string, userId: string, at: string): Promise<void>;
  findMessages(
    conversationId: string,
    before: string | null,
    limit: number,
    /**
     * The live delta's floor (#2262): only rows at or after this `created_at`.
     * `before` and `after` are never both set by a caller.
     */
    after?: string | null
  ): Promise<ChatMessageRecord[]>;
  findMessagesByIds(ids: string[]): Promise<ChatMessageRecord[]>;
  /**
   * One message's stored drawing, read through the caller's own RLS (#2324).
   * `null` is "not yours to see" or "no drawing", never "broken".
   */
  findMessageVisual(id: string): Promise<VisualSpec | null>;
  findAttachments(messageIds: string[]): Promise<ChatAttachmentRecord[]>;
  /**
   * One attachment of a thread, read through the caller's own RLS, so a
   * non-member's id finds nothing. `null` is "not yours to see", never "broken".
   */
  findAttachmentInConversation(
    conversationId: string,
    attachmentId: string
  ): Promise<ChatAttachmentRecord | null>;
  /**
   * The named attachments of one thread, read through the same RLS with the same
   * embedded filter. A page's pictures are signed in one answer (#2302), so this
   * is the read behind that batch; ids of another thread simply do not come back.
   */
  findAttachmentsInConversation(
    conversationId: string,
    attachmentIds: string[]
  ): Promise<ChatAttachmentRecord[]>;
  /** The caller's attachment allowances: the file cap, the day, the totals. */
  attachmentAllowance(): Promise<ChatAttachmentAllowanceRecord>;
  insertMessage(input: InsertMessageInput): Promise<InsertMessageResult>;
  /**
   * Writes a forwarded copy through the guarded `forward_chat_message` RPC,
   * then attaches the bytes the service copied into the destination folder.
   */
  insertForwardedMessage(input: InsertForwardedMessageInput): Promise<InsertMessageResult>;
  updateMessageBody(id: string, userId: string, body: string): Promise<ChatMessageRecord | null>;
  /**
   * Tombstones one message for both sides through the database's single rule
   * (ADR-0113). False when the caller may not remove it, the id is unknown, or
   * the row was already a tombstone.
   */
  tombstoneMessage(id: string): Promise<boolean>;
  reportConversation(
    conversationId: string,
    reason: string,
    reportedUserId: string | null
  ): Promise<string>;
  /** Closes a direct request for both sides: the requester takes it back. */
  withdrawRequest(conversationId: string): Promise<void>;
  /** Puts a closed direct thread back to `requested`; false when it was open. */
  requestThread(conversationId: string): Promise<boolean>;
  blockUser(blockerId: string, blockedId: string): Promise<void>;
  unblockUser(blockerId: string, blockedId: string): Promise<void>;
  findBlockedIds(blockerId: string): Promise<string[]>;
  /** The ids among `ids` blocked with the viewer in either direction, in one read. */
  blockedAmong(viewerId: string, ids: string[]): Promise<string[]>;
}
