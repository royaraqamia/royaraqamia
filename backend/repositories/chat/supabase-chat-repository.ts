import type { SupabaseClient } from '@supabase/supabase-js';

import { ChatLocationSchema, parseChatAgentPhase } from '@/shared/contracts/chat';
import type { Database } from '@/backend/models/database.types';
import {
  AgentThreadCapError,
  AgentThreadExistsError,
  ChatThreadFullError,
  DirectThreadExistsError,
} from '@/backend/shared/domain/chat';
import {
  type AddParticipantInput,
  type ChatAttachmentRecord,
  type ChatConversationRecord,
  type ChatMessageRecord,
  type ChatParticipantRecord,
  type ChatRepository,
  type ChatThreadRow,
  type CreateConversationInput,
  type InsertMessageInput,
} from '@/backend/repositories/chat/chat-repository';
import { isNotFoundError, repositoryFailure } from '@/backend/shared/repository-error';
import {
  createBlockListRepository,
  type BlockListRepository,
} from '@/backend/repositories/blocks/block-list-repository';
import { readChatUnreadTotals } from '@/backend/repositories/chat/supabase-chat-unread';
import { visualIntrinsicSize, VisualSpecSchema } from '@/shared/contracts/visual';
import { decodeStoredChatMedia, encodeStoredChatMedia } from './chat-media-record';
import type { WebSource } from '@/shared/contracts/web-search';

type ConversationRow = Database['public']['Tables']['chat_conversations']['Row'];
type ParticipantRow = Database['public']['Tables']['chat_participants']['Row'];
type MessageRow = Database['public']['Tables']['chat_messages']['Row'];

/**
 * A thread-page read, which draws no `visual_svg` (#2324). `has_visual` says
 * whether the row has one to ask for, and `visual_width`/`visual_height` reserve
 * its box. A write or replay still answers the full row, which is why the
 * column stays optional here and `toMessage` reads it when it is present.
 */
type MessagePageRow = Omit<MessageRow, 'visual_svg'> & {
  visual_svg?: MessageRow['visual_svg'];
};

type AttachmentRow = Database['public']['Tables']['chat_attachments']['Row'];

/**
 * The columns a message row draws (#2324). `visual_svg` is deliberately absent:
 * the largest payload in the table is fetched only by the row about to show it.
 */
const MESSAGE_PAGE_COLUMNS =
  'id,conversation_id,sender_id,sender_kind,body,reply_to_id,edited_at,deleted_at,created_at,client_id,sources,media,location,has_visual,visual_width,visual_height,forwarded_from_id,forwarded_from_kind,forwarded_from_user_id,forwarded_specialist_key';

/** Postgres' unique_violation: the second direct thread between two people. */
const UNIQUE_VIOLATION = '23505';

/** The guard and the policies refuse with `insufficient_privilege`. */
const POLICY_REFUSAL = '42501';

/** `private.enforce_chat_attachment_quota` raises this when 1 GB is crossed. */
const QUOTA_EXCEEDED = '53400';

/** `CH001`: a group is full, or a member's live specialist threads hit the cap. */
const THREAD_FULL = 'CH001';

function causeCode(error: unknown): string | null {
  const cause = (error as { cause?: unknown } | null)?.cause;
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    return String((cause as { code: unknown }).code);
  }
  return null;
}

/** Whatever PostgREST said, in the one shape the service maps to a message. */
function underlyingCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code: unknown }).code);
  }
  return causeCode(error);
}

/** PostgREST passes a Postgres `RAISE ... USING DETAIL` through as `details`. */
function errorDetail(error: unknown): string | null {
  const cause = (error as { cause?: unknown } | null)?.cause;
  for (const source of [error, cause]) {
    if (typeof source === 'object' && source !== null && 'details' in source) {
      const value = (source as { details?: unknown }).details;
      if (typeof value === 'string' && value) return value;
    }
  }
  return null;
}

function capFrom(error: unknown, fallback: number): number {
  const parsed = Number.parseInt(errorDetail(error) ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function toConversation(row: ConversationRow): ChatConversationRecord {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    specialistKey: row.specialist_key,
    status: row.status,
    createdBy: row.created_by,
    lastMessageAt: row.last_message_at,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
  };
}

function toParticipant(row: ParticipantRow): ChatParticipantRecord {
  return {
    conversationId: row.conversation_id,
    userId: row.user_id,
    role: row.role,
    status: row.status,
    lastReadAt: row.last_read_at,
    joinedAt: row.joined_at,
  };
}

function toMessage(row: MessagePageRow): ChatMessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderKind: row.sender_kind as ChatMessageRecord['senderKind'],
    body: row.body,
    replyToId: row.reply_to_id,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    clientId: row.client_id,
    sources: (row.sources as WebSource[] | null) ?? null,
    // A page read has the marker, not the drawing (#2324); a write or replay
    // still carries `visual_svg` and answers it inline.
    hasVisual: row.has_visual ?? Boolean(row.visual_svg),
    visualWidth: row.visual_width ?? null,
    visualHeight: row.visual_height ?? null,
    visual: row.visual_svg ? (VisualSpecSchema.safeParse(row.visual_svg).data ?? null) : null,
    media: decodeStoredChatMedia(row.media),
    location: row.location ? (ChatLocationSchema.safeParse(row.location).data ?? null) : null,
    forwardedFromId: row.forwarded_from_id ?? null,
    forwardedFromKind:
      row.forwarded_from_kind === 'user' || row.forwarded_from_kind === 'agent'
        ? row.forwarded_from_kind
        : null,
    forwardedFromUserId: row.forwarded_from_user_id ?? null,
    forwardedSpecialistKey: row.forwarded_specialist_key ?? null,
  };
}

function toAttachment(row: AttachmentRow): ChatAttachmentRecord {
  return {
    id: row.id,
    messageId: row.message_id,
    uploaderId: row.uploader_id,
    storagePath: row.storage_path,
    fileName: row.file_name,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    width: row.width ?? null,
    height: row.height ?? null,
    peaks: row.peaks ?? null,
  };
}

/**
 * The chat tables for one signed-in caller. Every query runs on the session's
 * own client, so RLS — not this file — decides which rows exist for it.
 */
export function createSupabaseChatRepository(
  supabase: SupabaseClient<Database>,
  blocks: BlockListRepository = createBlockListRepository(supabase)
): ChatRepository {
  /**
   * The row a replayed write already made (#1033), or null when the collision
   * was not this writer's. Read through the caller's own RLS, like every other
   * query here.
   */
  async function findReplay(senderId: string | null, clientId: string): Promise<MessageRow | null> {
    if (!senderId) return null;

    const { data, error } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('sender_id', senderId)
      .eq('client_id', clientId)
      .maybeSingle();

    if (error && !isNotFoundError(error)) {
      throw repositoryFailure('chat.findReplayedMessage', error);
    }
    return data;
  }

  /** The two list RPCs answer the same shape; one mapper keeps them one row. */
  function toThreadRows(data: unknown): ChatThreadRow[] {
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      kind: String(row.kind),
      title: (row.title as string | null) ?? null,
      specialistKey: (row.specialist_key as string | null) ?? null,
      status: String(row.status),
      createdAt: String(row.created_at),
      lastMessageAt: (row.last_message_at as string | null) ?? null,
      unreadCount: Number(row.unread_count ?? 0),
      openActions: Number(row.open_actions ?? 0),
      lastMessageBody: (row.last_message_body as string | null) ?? null,
      lastMessageSenderKind:
        (row.last_message_sender_kind as ChatThreadRow['lastMessageSenderKind']) ?? null,
      lastMessageCreatedAt: (row.last_message_created_at as string | null) ?? null,
      lastMessageHasAttachments: Boolean(row.last_message_has_attachments),
      lastMessageAttachmentMimeTypes:
        (row.last_message_attachment_mime_types as string[] | null) ?? null,
      lastMessageHasLocation: Boolean(row.last_message_has_location),
      lastMessageHasVisual: Boolean(row.last_message_has_visual),
      myDraftBody: (row.my_draft_body as string | null) ?? null,
      myDraftAttachmentMimeTypes: (row.my_draft_attachment_mime_types as string[] | null) ?? null,
      counterpartId: (row.counterpart_id as string | null) ?? null,
      myStatus: String(row.my_status),
      myRole: String(row.my_role),
      myLastReadAt: (row.my_last_read_at as string | null) ?? null,
      /**
       * The single-thread RPC projects the conversation's own columns, so the
       * row arrives complete. The list RPC does not, which is why
       * `attachThreadExtras` still fills them there.
       */
      turnPhase: parseChatAgentPhase(row.turn_phase as string | null),
      archivedAt: (row.archived_at as string | null) ?? null,
    }));
  }

  /**
   * The live turn's phase and the archive stamp are columns on the
   * conversation, projected by the durable turn (#2011). One bounded read by
   * primary key keeps each RPC single-purpose; the RLS policy the read already
   * passed is the same one that admits these rows.
   */
  async function attachThreadExtras(rows: ChatThreadRow[]): Promise<ChatThreadRow[]> {
    if (rows.length === 0) return rows;

    const { data: extras, error } = await supabase
      .from('chat_conversations')
      .select('id, turn_phase, archived_at')
      .in(
        'id',
        rows.map((row) => row.id)
      );
    if (error) throw repositoryFailure('chat.listThreads.phase', error);

    const byId = new Map(
      (extras ?? []).map((row) => [
        row.id,
        {
          turnPhase: parseChatAgentPhase(row.turn_phase as string | null),
          archivedAt: row.archived_at ?? null,
        },
      ])
    );

    return rows.map((row) => ({
      ...row,
      turnPhase: byId.get(row.id)?.turnPhase ?? null,
      archivedAt: byId.get(row.id)?.archivedAt ?? null,
    }));
  }

  return {
    async listThreads(page) {
      const { data, error } = await supabase.rpc('list_chat_threads', {
        p_limit: page?.limit ?? 50,
        p_before: page?.before ?? null,
        p_before_id: page?.beforeId ?? null,
      });
      if (error) throw repositoryFailure('chat.listThreads', error);

      return attachThreadExtras(toThreadRows(data));
    },

    async findThreadSummary(conversationId) {
      const { data, error } = await supabase.rpc('get_chat_thread', {
        p_conversation_id: conversationId,
      });
      if (error) throw repositoryFailure('chat.findThreadSummary', error);

      return toThreadRows(data)[0] ?? null;
    },

    async listArchivedThreads(limit = 100) {
      const { data, error } = await supabase.rpc('list_archived_chat_threads', {
        p_limit: limit,
      });
      if (error) throw repositoryFailure('chat.listArchivedThreads', error);

      return attachThreadExtras(toThreadRows(data));
    },

    async setThreadArchived(conversationId, archived) {
      const { data, error } = await supabase.rpc('set_chat_thread_archived', {
        p_conversation_id: conversationId,
        p_archived: archived,
      });
      if (error) throw repositoryFailure('chat.setThreadArchived', error);
      return data === true;
    },

    async chatUnreadTotals() {
      return readChatUnreadTotals(supabase);
    },

    async findConversation(id) {
      const { data, error } = await supabase
        .from('chat_conversations')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error && !isNotFoundError(error)) {
        throw repositoryFailure('chat.findConversation', error);
      }
      return data ? toConversation(data) : null;
    },

    async findParticipants(conversationId) {
      const { data, error } = await supabase
        .from('chat_participants')
        .select('*')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true });

      if (error) throw repositoryFailure('chat.findParticipants', error);
      return (data ?? []).map(toParticipant);
    },

    async findDirectPeer(conversationId) {
      const { data, error } = await supabase.rpc('chat_direct_peer', {
        p_conversation_id: conversationId,
      });

      if (error) throw repositoryFailure('chat.findDirectPeer', error);
      return (data as string | null) ?? null;
    },

    async resolveActiveDirectPeers(viewerId, peerIds) {
      const unique = [...new Set(peerIds)].filter((id) => id !== viewerId);
      if (unique.length === 0) return new Map();

      const { data, error } = await supabase.rpc('resolve_active_direct_peers', {
        p_viewer_id: viewerId,
        p_peer_ids: unique,
      });

      if (error) throw repositoryFailure('chat.resolveActiveDirectPeers', error);
      return new Map((data ?? []).map((row) => [row.peer_id, row.conversation_id]));
    },

    async findThreadIdByDirectKey(key) {
      const { data, error } = await supabase
        .from('chat_conversations')
        .select('id')
        .eq('direct_key', key)
        .maybeSingle();

      if (error && !isNotFoundError(error)) {
        throw repositoryFailure('chat.findThreadIdByDirectKey', error);
      }
      return data?.id ?? null;
    },

    async findAgentThreadId(userId) {
      const { data, error } = await supabase
        .from('chat_conversations')
        .select('id')
        .eq('kind', 'agent')
        .eq('created_by', userId)
        // The general thread is the one with no key; specialist threads are
        // many and are never the answer to "open the member's assistant".
        .is('specialist_key', null)
        // An archived general thread is still the one row the member owns: the
        // partial index covers it, so restoring must not try to make another.
        .order('created_at', { ascending: true })
        .limit(1);

      if (error) throw repositoryFailure('chat.findAgentThreadId', error);
      return data?.[0]?.id ?? null;
    },

    async findActiveAgentThreadId(userId, specialistKey) {
      let query = supabase
        .from('chat_conversations')
        .select('id')
        .eq('kind', 'agent')
        .eq('created_by', userId)
        .eq('status', 'active')
        .is('archived_at', null)
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(1);
      query =
        specialistKey === null
          ? query.is('specialist_key', null)
          : query.eq('specialist_key', specialistKey);

      const { data, error } = await query;
      if (error) throw repositoryFailure('chat.findActiveAgentThreadId', error);
      return data?.[0]?.id ?? null;
    },

    async countAssistantThreads(userId, specialistKey) {
      const { count, error } = await supabase
        .from('chat_conversations')
        .select('id', { count: 'exact', head: true })
        .eq('kind', 'agent')
        .eq('created_by', userId)
        .eq('specialist_key', specialistKey);

      if (error) throw repositoryFailure('chat.countAssistantThreads', error);
      return count ?? 0;
    },

    async createConversation(input: CreateConversationInput) {
      const { data, error } = await supabase
        .from('chat_conversations')
        .insert({
          kind: input.kind,
          title: input.title ?? null,
          specialist_key: input.specialistKey ?? null,
          created_by: input.createdBy,
          status: input.status,
        })
        .select()
        .single();

      if (error) {
        // `chat_agent_general_thread_idx` refuses a second general thread for
        // the same member; that is an outcome the service answers with the
        // thread that already exists (#890, #2008).
        if (input.kind === 'agent' && underlyingCode(error) === UNIQUE_VIOLATION) {
          throw new AgentThreadExistsError();
        }
        // `private.enforce_chat_agent_thread_cap` carries the plan's number in
        // its detail so the refusal can name it instead of reading as a 500.
        if (input.kind === 'agent' && underlyingCode(error) === THREAD_FULL) {
          throw new AgentThreadCapError(capFrom(error, 20));
        }
        throw repositoryFailure('chat.createConversation', error);
      }
      return toConversation(data);
    },

    async addParticipant(input: AddParticipantInput) {
      const { error } = await supabase.from('chat_participants').insert({
        conversation_id: input.conversationId,
        user_id: input.userId,
        role: input.role ?? 'member',
        status: input.status ?? 'active',
        invited_by: input.invitedBy ?? null,
        joined_at: (input.status ?? 'active') === 'active' ? new Date().toISOString() : null,
      });

      if (error) {
        // The second direct thread between two people trips the pair index;
        // that is an outcome the service answers with the existing thread.
        if (underlyingCode(error) === UNIQUE_VIOLATION) throw new DirectThreadExistsError();
        // A group that already holds its 32 live members is a full room, not a
        // data-access failure: the service names it and the invite stops there.
        if (underlyingCode(error) === THREAD_FULL) throw new ChatThreadFullError();
        throw repositoryFailure('chat.addParticipant', error);
      }
    },

    async ensureOwnerParticipant(conversationId, userId) {
      const { error } = await supabase.from('chat_participants').upsert(
        {
          conversation_id: conversationId,
          user_id: userId,
          role: 'owner',
          status: 'active',
          joined_at: new Date().toISOString(),
        },
        // The pair key of a roster row: only an existing row is ignored, so a
        // conflict on any other constraint still raises.
        { onConflict: 'conversation_id,user_id', ignoreDuplicates: true }
      );

      if (error) throw repositoryFailure('chat.ensureOwnerParticipant', error);
    },

    async setParticipantStatus(conversationId, userId, status) {
      const { error } = await supabase
        .from('chat_participants')
        .update({
          status,
          joined_at: status === 'active' ? new Date().toISOString() : null,
        })
        .eq('conversation_id', conversationId)
        .eq('user_id', userId);

      if (error) throw repositoryFailure('chat.setParticipantStatus', error);
    },

    async setLastRead(conversationId, userId, at) {
      const { error } = await supabase
        .from('chat_participants')
        .update({ last_read_at: at })
        .eq('conversation_id', conversationId)
        .eq('user_id', userId);

      if (error) throw repositoryFailure('chat.setLastRead', error);
    },

    async findMessages(conversationId, before, limit, after) {
      let query = supabase
        .from('chat_messages')
        .select(MESSAGE_PAGE_COLUMNS)
        .eq('conversation_id', conversationId)
        // A tombstone stays in the table for Realtime and replay, but it is not
        // part of a thread: a deleted line vanishes for both parties (ADR-0113).
        .is('deleted_at', null)
        .order('created_at', { ascending: false });

      if (before) query = query.lt('created_at', before);
      // `gte`, not `gt`: the newest line the client holds is a second copy of
      // the boundary row, which its own merge drops by id, and a line written in
      // the same instant is not lost to a tie (#2262).
      if (after) query = query.gte('created_at', after);

      const { data, error } = await query.limit(limit);
      if (error) throw repositoryFailure('chat.findMessages', error);
      return (data ?? []).map((row) => toMessage(row as MessagePageRow));
    },

    async findMessagesByIds(ids) {
      if (ids.length === 0) return [];
      const { data, error } = await supabase
        .from('chat_messages')
        .select(MESSAGE_PAGE_COLUMNS)
        .in('id', ids);
      if (error) throw repositoryFailure('chat.findMessagesByIds', error);
      return (data ?? []).map((row) => toMessage(row as MessagePageRow));
    },

    async findMessageVisual(id) {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('visual_svg')
        .eq('id', id)
        .maybeSingle();
      if (error) throw repositoryFailure('chat.findMessageVisual', error);
      if (!data?.visual_svg) return null;
      return VisualSpecSchema.safeParse(data.visual_svg).data ?? null;
    },

    async findAttachments(messageIds) {
      if (messageIds.length === 0) return [];
      const { data, error } = await supabase
        .from('chat_attachments')
        .select('*')
        .in('message_id', messageIds);

      if (error) throw repositoryFailure('chat.findAttachments', error);
      return (data ?? []).map(toAttachment);
    },

    async findAttachmentInConversation(conversationId, attachmentId) {
      // The embedded filter is the point: the id alone would find an attachment
      // of another thread the caller is also a member of, and the route names
      // the thread it was opened on.
      const { data, error } = await supabase
        .from('chat_attachments')
        .select('*, chat_messages!inner(conversation_id)')
        .eq('id', attachmentId)
        .eq('chat_messages.conversation_id', conversationId)
        .maybeSingle();

      if (error && !isNotFoundError(error)) {
        throw repositoryFailure('chat.findAttachmentInConversation', error);
      }
      return data ? toAttachment(data as unknown as AttachmentRow) : null;
    },

    async findAttachmentsInConversation(conversationId, attachmentIds) {
      // Same filter as the single read, widened to a page's ids (#2302): the
      // answer is only ever the attachments of the thread the caller opened.
      if (attachmentIds.length === 0) return [];
      const { data, error } = await supabase
        .from('chat_attachments')
        .select('*, chat_messages!inner(conversation_id)')
        .in('id', attachmentIds)
        .eq('chat_messages.conversation_id', conversationId);

      if (error) throw repositoryFailure('chat.findAttachmentsInConversation', error);
      return (data ?? []).map((row) => toAttachment(row as unknown as AttachmentRow));
    },

    async attachmentAllowance() {
      const { data, error } = await supabase.rpc('chat_attachment_allowance');
      if (error) throw repositoryFailure('chat.attachmentAllowance', error);

      const row = (data ?? [])[0] as
        | {
            file_bytes: number;
            today_used_bytes: number;
            today_limit_bytes: number;
            total_used_bytes: number;
            total_limit_bytes: number;
            project_used_bytes: number;
            project_limit_bytes: number;
          }
        | undefined;

      // A settings row is a singleton the migration seeds. An empty answer means
      // the deployment is older than this migration, and zeros fail closed: the
      // composer refuses a file instead of overspending a cap nothing enforces.
      return {
        fileBytes: Number(row?.file_bytes ?? 0),
        todayUsedBytes: Number(row?.today_used_bytes ?? 0),
        todayLimitBytes: Number(row?.today_limit_bytes ?? 0),
        totalUsedBytes: Number(row?.total_used_bytes ?? 0),
        totalLimitBytes: Number(row?.total_limit_bytes ?? 0),
        projectUsedBytes: Number(row?.project_used_bytes ?? 0),
        projectLimitBytes: Number(row?.project_limit_bytes ?? 0),
      };
    },

    async insertMessage(input: InsertMessageInput) {
      // The row reserves the drawing's box before the SVG is fetched (#2324):
      // the size is read once, here, from the SVG that is being stored.
      const visualBox = input.visual ? visualIntrinsicSize(input.visual.svg) : null;
      const { data, error } = await supabase
        .from('chat_messages')
        .insert({
          conversation_id: input.conversationId,
          sender_id: input.senderId,
          sender_kind: input.senderKind,
          body: input.body,
          reply_to_id: input.replyToId ?? null,
          client_id: input.clientId ?? null,
          ...(input.sources ? { sources: input.sources } : {}),
          ...(input.visual
            ? {
                visual_svg: input.visual,
                visual_width: visualBox?.width ?? null,
                visual_height: visualBox?.height ?? null,
              }
            : {}),
          ...(input.media?.length ? { media: encodeStoredChatMedia(input.media) } : {}),
          ...(input.location ? { location: input.location } : {}),
        })
        .select()
        .single();

      if (error) {
        // A line queued offline is replayed when the connection returns
        // (#1033): the second attempt collides with the row the first one
        // wrote, and that row — with the attachments it already has — is the
        // answer. A collision without a client id is still an outage.
        if (input.clientId && underlyingCode(error) === UNIQUE_VIOLATION) {
          const replayed = await findReplay(input.senderId, input.clientId);
          if (replayed) return { record: toMessage(replayed), attachmentFailure: null };
        }
        throw repositoryFailure('chat.insertMessage', error);
      }

      const attachments = input.attachments ?? [];
      if (attachments.length > 0 && input.senderId) {
        const { error: attachError } = await supabase.from('chat_attachments').insert(
          attachments.map((attachment) => ({
            message_id: data.id,
            uploader_id: input.senderId as string,
            storage_path: attachment.storagePath,
            file_name: attachment.fileName,
            mime_type: attachment.mimeType,
            byte_size: attachment.byteSize,
            width: attachment.width ?? null,
            height: attachment.height ?? null,
            peaks: attachment.peaks ?? null,
          }))
        );

        if (attachError) {
          const code = underlyingCode(attachError);
          const message =
            typeof attachError === 'object' && 'message' in attachError
              ? String((attachError as { message: unknown }).message)
              : null;

          if (code === POLICY_REFUSAL) {
            // The path guard or the insert policy refused: a policy answer, not
            // an outage, and the service names it.
            return { record: toMessage(data), attachmentFailure: { code, message } };
          }
          if (code === QUOTA_EXCEEDED) {
            return { record: toMessage(data), attachmentFailure: { code, message } };
          }
          throw repositoryFailure('chat.insertAttachments', attachError);
        }
      }

      return { record: toMessage(data), attachmentFailure: null };
    },

    async insertForwardedMessage(input) {
      const { data, error } = await supabase.rpc('forward_chat_message', {
        p_source_message_id: input.sourceMessageId,
        p_conversation_id: input.conversationId,
        p_media: input.media?.length ? encodeStoredChatMedia(input.media) : null,
      });

      if (error) throw repositoryFailure('chat.insertForwardedMessage', error);
      // A composite return arrives as the row itself; some PostgREST versions
      // answer a one-row array, so accept both (the scan-history write does the
      // same).
      const row = (Array.isArray(data) ? data[0] : data) as unknown as MessageRow;
      if (!row?.id) {
        throw repositoryFailure('chat.insertForwardedMessage', new Error('no row returned'));
      }
      const record = toMessage(row);

      const attachments = input.attachments ?? [];
      if (attachments.length > 0) {
        const { error: attachError } = await supabase.from('chat_attachments').insert(
          attachments.map((attachment) => ({
            message_id: record.id,
            uploader_id: record.senderId as string,
            storage_path: attachment.storagePath,
            file_name: attachment.fileName,
            mime_type: attachment.mimeType,
            byte_size: attachment.byteSize,
            width: attachment.width ?? null,
            height: attachment.height ?? null,
            peaks: attachment.peaks ?? null,
          }))
        );

        if (attachError) {
          const code = underlyingCode(attachError);
          const message =
            typeof attachError === 'object' && 'message' in attachError
              ? String((attachError as { message: unknown }).message)
              : null;

          if (code === POLICY_REFUSAL) {
            return { record, attachmentFailure: { code, message } };
          }
          if (code === QUOTA_EXCEEDED) {
            return { record, attachmentFailure: { code, message } };
          }
          throw repositoryFailure('chat.insertForwardedAttachments', attachError);
        }
      }

      return { record, attachmentFailure: null };
    },

    async updateMessageBody(id, userId, body) {
      const { data, error } = await supabase
        .from('chat_messages')
        .update({ body })
        .eq('id', id)
        .eq('sender_id', userId)
        .select()
        .maybeSingle();

      if (error && !isNotFoundError(error)) {
        // An edit past the window is the guard answering, not a failure: hand it
        // back as "no row changed" so the service names the refusal (403).
        if (underlyingCode(error) === POLICY_REFUSAL) return null;
        throw repositoryFailure('chat.updateMessageBody', error);
      }
      return data ? toMessage(data) : null;
    },

    async tombstoneMessage(id) {
      // The database is the one rule: a direct or agent thread lets either
      // participant remove any line, a group lets the sender remove theirs.
      // `false` is a refusal, not an outage (ADR-0113 amendment).
      const { data, error } = await supabase.rpc('tombstone_chat_message', {
        p_message_id: id,
      });

      if (error) throw repositoryFailure('chat.tombstoneMessage', error);
      return data === true;
    },

    async reportConversation(conversationId, reason, reportedUserId) {
      const { data, error } = await supabase.rpc('report_chat_conversation', {
        p_conversation_id: conversationId,
        p_reason: reason,
        p_reported_user_id: reportedUserId,
      });

      if (error) throw repositoryFailure('chat.reportConversation', error);
      return String(data);
    },

    async withdrawRequest(conversationId) {
      const { error } = await supabase.rpc('withdraw_chat_request', {
        p_conversation_id: conversationId,
      });

      if (error) throw repositoryFailure('chat.withdrawRequest', error);
    },

    async requestThread(conversationId) {
      const { data, error } = await supabase.rpc('request_chat_conversation', {
        p_conversation_id: conversationId,
      });

      if (error) throw repositoryFailure('chat.requestThread', error);
      return data === true;
    },

    async blockUser(blockerId, blockedId) {
      const { error } = await supabase
        .from('blocks')
        .insert({ blocker_id: blockerId, blocked_id: blockedId });

      // Re-blocking is idempotent from the member's point of view.
      if (error && underlyingCode(error) !== UNIQUE_VIOLATION) {
        throw repositoryFailure('chat.blockUser', error);
      }
    },

    async unblockUser(blockerId, blockedId) {
      const { error } = await supabase
        .from('blocks')
        .delete()
        .eq('blocker_id', blockerId)
        .eq('blocked_id', blockedId);

      if (error) throw repositoryFailure('chat.unblockUser', error);
    },

    async findBlockedIds(blockerId) {
      const { data, error } = await supabase
        .from('blocks')
        .select('blocked_id')
        .eq('blocker_id', blockerId);

      if (error) throw repositoryFailure('chat.findBlockedIds', error);
      return (data ?? []).map((row) => row.blocked_id);
    },

    async blockedAmong(viewerId, ids) {
      return blocks.blockedAmong(viewerId, ids);
    },
  };
}
