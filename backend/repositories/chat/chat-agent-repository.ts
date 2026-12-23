import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type { ChatMessageRecord } from '@/backend/repositories/chat/chat-repository';
import { repositoryFailure } from '@/backend/shared/repository-error';
import type { ChatAgentMeters, ChatAgentPhase, ChatAttachmentInput } from '@/shared/contracts/chat';
import type { ScreenContextInput } from '@/shared/contracts/screen-context';
import type { WebSource } from '@/shared/contracts/web-search';
import {
  visualIntrinsicSize,
  VisualSpecSchema,
  type VisualRenderSpec,
  type VisualSpec,
} from '@/shared/contracts/visual';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import { decodeStoredChatMedia, encodeStoredChatMedia } from './chat-media-record';

type MessageRow = Database['public']['Tables']['chat_messages']['Row'];
type TurnRow = Database['public']['Tables']['agent_turns']['Row'];

/** Who opened a turn: a member at their screen, or an unattended run. */
export type AgentTurnOrigin = 'member' | 'run';

/** What a worker needs to finish a turn: who asked, in which thread, and what. */
export interface AgentTurnRow {
  id: string;
  conversationId: string;
  memberId: string;
  question: string;
  resumes: number;
  state?: string;
  /** The console separates a watched question from a scheduled run by this. */
  origin?: AgentTurnOrigin;
  /** The files the member sent with the question (ADR-0233 decision 7). */
  attachments?: ChatAttachmentInput[];
  /**
   * Where the question was asked (ADR-0181 decision 5). The POST writes it as
   * a mailbox for the runner; only the first claim reads it, and the row
   * clears it on the way to a terminal state.
   */
  screen?: ScreenContextInput | null;
  clientId?: string | null;
}

/** The one line the runner logs and the operator reads (#2007). */
export interface TurnQueueStats {
  queued: number;
  running: number;
  oldestWaitMs: number;
  oldestRunMs: number;
}

/** The allowance row `public.chat_agent_allowance(p_user_id)` answers. */
interface AllowanceRow {
  plan: string;
  member_used: number;
  member_cap: number;
  project_used: number;
  project_limit: number;
  resets_at: string;
}

function toMessage(row: MessageRow): ChatMessageRecord {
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
    hasVisual: row.has_visual ?? Boolean(row.visual_svg),
    visualWidth: row.visual_width ?? null,
    visualHeight: row.visual_height ?? null,
    visual: row.visual_svg ? (VisualSpecSchema.safeParse(row.visual_svg).data ?? null) : null,
    media: decodeStoredChatMedia(row.media),
  };
}

function toTurn(row: TurnRow): AgentTurnRow {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    memberId: row.member_id,
    question: row.question ?? '',
    resumes: row.resumes,
    state: row.state,
    origin: row.origin === 'run' ? 'run' : 'member',
    attachments: (row.attachments as unknown as ChatAttachmentInput[] | null) ?? [],
    screen: (row.screen as unknown as ScreenContextInput | null) ?? null,
    clientId: row.client_id,
  };
}

/**
 * The assistant's own data access.
 *
 * This is the chats surface's one service-role writer, and it is deliberately
 * narrow: it may insert an `agent` message (`sender_kind = 'agent'`,
 * `sender_id = null`) and read one aggregate allowance. The RLS insert policy on
 * `chat_messages` allows `sender_kind = 'user'` only, because a model must never
 * be able to speak with a member's identity; the thread is still *read* under
 * the caller's own session, so no service-role read path is added (#817).
 *
 * The allowance is one call because `usage_events` grants nothing to a session
 * and the project's total is a number no member's RLS can see.
 *
 * `agent_turns` is the record that outlives the request: the attempt count, the
 * text that had already streamed when a turn failed, and how it ended. No
 * session is written there — a server-side copy of a member's session would
 * rotate the browser's refresh token out from under them (`docs/security.md`).
 */
export interface ChatAgentRepository {
  allowance(userId: string): Promise<ChatAgentMeters>;
  /** Writes the assistant's reply. The conversation is the caller's own thread. */
  insertAgentMessage(
    conversationId: string,
    body: string,
    sources?: WebSource[],
    visual?: VisualSpec | null,
    media?: ChatMedia[] | null,
    turnId?: string
  ): Promise<ChatMessageRecord>;
  /**
   * Attach the file a confirmed card generated to that card's assistant line
   * (ADR-0216). The row is ours to write: the member may only read their thread,
   * and the descriptor is never a vendor URL.
   */
  setMessageMedia(messageId: string, media: ChatMedia[]): Promise<void>;
  /** Opens the record of one turn and answers its id. A queued turn is claimed by the runner. */
  startTurn(
    conversationId: string,
    memberId: string,
    question: string,
    extras?: {
      attachments?: ChatAttachmentInput[];
      screen?: ScreenContextInput;
      clientId?: string;
      /** The usage_events row reserved by the POST, released if the turn fails (ADR-0233). */
      usageEventId?: string | null;
      /** A run's row is created running: the sweep owns it, so no queue claims it. */
      origin?: AgentTurnOrigin;
    }
  ): Promise<string>;
  /** The words a voice note turned out to hold, written once it is transcribed. */
  setTurnQuestion(turnId: string, question: string): Promise<void>;
  /**
   * Writes a voice note's transcript into the member's own message body without
   * stamping it as a member edit (ADR-0126). The worker calls it on the service
   * role after the attachment-only question row already exists.
   */
  setMessageTranscript(messageId: string, userId: string, body: string): Promise<boolean>;
  /** Counts a retry the turn is about to take. */
  recordAttempt(turnId: string, attempts: number): Promise<void>;
  /** The answer landed. */
  settleTurn(turnId: string): Promise<void>;
  /** The turn ended without an answer; what streamed and why are kept. */
  failTurn(turnId: string, failure: { error: string; partialText: string }): Promise<void>;
  /**
   * Queue the motion a turn drew, so a later wake can render it to MP4
   * (ADR-0215 amendment). Optional so a test double that never animates needs
   * no queue, and a failure here never fails the turn that already drew.
   */
  enqueueVisualRender?(
    conversationId: string,
    memberId: string,
    spec: VisualRenderSpec
  ): Promise<void>;
  /** Turns whose request is gone, oldest first. */
  dueTurns(limit: number): Promise<string[]>;
  /** The lease: null when another worker won the turn, or it is not abandoned. */
  claimTurn(turnId: string): Promise<AgentTurnRow | null>;
  /**
   * The runner's claim: the oldest queued turn whose member is not already in
   * flight, or null when the queue is empty. The exclusion list is the fair
   * round-robin (#2007); an empty list keeps the old "oldest turn" behaviour.
   */
  claimQueuedTurn(excludeMemberIds?: string[]): Promise<AgentTurnRow | null>;
  /** Queue depth, wait and run time for the runner's dashboard line. */
  queueStats(): Promise<TurnQueueStats>;
  /** A turn in this thread, for the event stream's membership check. */
  findTurn(turnId: string, conversationId: string): Promise<AgentTurnRow | null>;
  /** A retried POST finds its own turn by the client id of its question. */
  findTurnByClientId(clientId: string, conversationId: string): Promise<AgentTurnRow | null>;
  /** The open turn of a thread, read before its question is written. */
  openTurnForThread(conversationId: string): Promise<AgentTurnRow | null>;
  /** The member's in-flight turns, counted at enqueue against the 2 / 4 cap. */
  openTurnCount(memberId: string): Promise<number>;
  /** The phase the list and the thread draw, projected on the conversation. */
  setConversationPhase(conversationId: string, phase: ChatAgentPhase | null): Promise<void>;
  /** The member's stop: a running turn ends without an answer and is never restarted. */
  cancelTurn(turnId: string, memberId: string): Promise<boolean>;
}

export function createSupabaseChatAgentRepository(
  supabase: SupabaseClient<Database>
): ChatAgentRepository {
  return {
    async allowance(userId) {
      const { data, error } = await supabase.rpc('chat_agent_allowance', { p_user_id: userId });
      if (error) throw repositoryFailure('chat.agent.allowance', error);

      const row = (Array.isArray(data) ? data[0] : data) as AllowanceRow | null;
      if (!row) throw repositoryFailure('chat.agent.allowance', new Error('no allowance row'));

      return {
        plan: row.plan === 'pro' ? 'pro' : 'free',
        member: { used: Number(row.member_used), cap: Number(row.member_cap) },
        project: { used: Number(row.project_used), limit: Number(row.project_limit) },
        resetsAt: String(row.resets_at),
      };
    },

    async insertAgentMessage(conversationId, body, sources, visual, media, turnId) {
      // The drawing's box is written with it (#2324): the thread page reads the
      // marker and the size, and fetches the SVG only when the row draws it.
      const visualBox = visual ? visualIntrinsicSize(visual.svg) : null;
      const { data, error } = await supabase
        .from('chat_messages')
        .insert({
          conversation_id: conversationId,
          sender_id: null,
          sender_kind: 'agent',
          body,
          ...(sources && sources.length > 0 ? { sources } : {}),
          ...(visual
            ? {
                visual_svg: visual,
                visual_width: visualBox?.width ?? null,
                visual_height: visualBox?.height ?? null,
              }
            : {}),
          ...(media?.length ? { media: encodeStoredChatMedia(media) } : {}),
          ...(turnId ? { turn_id: turnId } : {}),
        })
        .select()
        .single();

      // A runner that came back after a crash finds the answer its predecessor
      // already wrote. The unique index on turn_id makes this the only race that
      // can happen here, and the read returns the one answer the member owns.
      if (error && error.code === '23505' && turnId) {
        const stored = await supabase
          .from('chat_messages')
          .select('*')
          .eq('turn_id', turnId)
          .single();
        if (stored.error) throw repositoryFailure('chat.agent.insertAgentMessage', stored.error);
        return toMessage(stored.data);
      }

      if (error) throw repositoryFailure('chat.agent.insertAgentMessage', error);
      return toMessage(data);
    },

    async setMessageMedia(messageId, media) {
      const { error } = await supabase
        .from('chat_messages')
        .update({ media: encodeStoredChatMedia(media) })
        .eq('id', messageId)
        .eq('sender_kind', 'agent');
      if (error) throw repositoryFailure('chat.agent.setMessageMedia', error);
    },

    async startTurn(conversationId, memberId, question, extras) {
      const origin = extras?.origin ?? 'member';
      const ownedAt = new Date().toISOString();
      const { data, error } = await supabase
        .from('agent_turns')
        .insert({
          conversation_id: conversationId,
          member_id: memberId,
          question,
          origin,
          // A scheduled run is inside its sweep's lease already. Creating it
          // `running` keeps the durable turn runner from executing it twice.
          state: origin === 'run' ? 'running' : 'queued',
          ...(origin === 'run' ? { claimed_at: ownedAt, started_at: ownedAt } : {}),
          ...(extras?.attachments?.length ? { attachments: extras.attachments } : {}),
          ...(extras?.screen ? { screen: extras.screen as never } : {}),
          ...(extras?.clientId ? { client_id: extras.clientId } : {}),
          ...(extras?.usageEventId ? { usage_event_id: extras.usageEventId } : {}),
        })
        .select('id')
        .single();

      if (error) throw repositoryFailure('chat.agent.startTurn', error);
      return data.id;
    },

    async setTurnQuestion(turnId, question) {
      const { error } = await supabase.from('agent_turns').update({ question }).eq('id', turnId);

      if (error) throw repositoryFailure('chat.agent.setTurnQuestion', error);
    },

    async setMessageTranscript(messageId, userId, body) {
      const { data, error } = await supabase.rpc('set_chat_message_transcript', {
        p_message_id: messageId,
        p_user_id: userId,
        p_body: body,
      });

      if (error) throw repositoryFailure('chat.agent.setMessageTranscript', error);
      return data === true;
    },

    async dueTurns(limit) {
      const { data, error } = await supabase.rpc('agent_turns_due', { p_limit: limit });
      if (error) throw repositoryFailure('chat.agent.dueTurns', error);
      return (data ?? []).map((row) => row.id);
    },

    async claimTurn(turnId) {
      const { data, error } = await supabase.rpc('claim_agent_turn', { p_turn_id: turnId });
      if (error) throw repositoryFailure('chat.agent.claimTurn', error);

      const row = (Array.isArray(data) ? data[0] : null) as TurnRow | null;
      return row ? toTurn(row) : null;
    },

    async claimQueuedTurn(excludeMemberIds = []) {
      const { data, error } = await supabase.rpc('claim_queued_agent_turn', {
        p_excluded_members: excludeMemberIds,
      });
      if (error) throw repositoryFailure('chat.agent.claimQueuedTurn', error);

      const row = (Array.isArray(data) ? data[0] : null) as TurnRow | null;
      return row ? toTurn(row) : null;
    },

    async queueStats() {
      const { data, error } = await supabase.rpc('agent_turn_queue_stats');
      if (error) throw repositoryFailure('chat.agent.queueStats', error);

      const row = (Array.isArray(data) ? data[0] : null) as {
        queued: number;
        running: number;
        oldest_wait_ms: number;
        oldest_run_ms: number;
      } | null;
      return {
        queued: Number(row?.queued ?? 0),
        running: Number(row?.running ?? 0),
        oldestWaitMs: Number(row?.oldest_wait_ms ?? 0),
        oldestRunMs: Number(row?.oldest_run_ms ?? 0),
      };
    },

    async findTurn(turnId, conversationId) {
      const { data, error } = await supabase
        .from('agent_turns')
        .select('*')
        .eq('id', turnId)
        .eq('conversation_id', conversationId)
        .maybeSingle();
      if (error) throw repositoryFailure('chat.agent.findTurn', error);
      return data ? toTurn(data as TurnRow) : null;
    },

    async findTurnByClientId(clientId, conversationId) {
      const { data, error } = await supabase
        .from('agent_turns')
        .select('*')
        .eq('client_id', clientId)
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw repositoryFailure('chat.agent.findTurnByClientId', error);
      return data ? toTurn(data as TurnRow) : null;
    },

    async openTurnForThread(conversationId) {
      const { data, error } = await supabase
        .from('agent_turns')
        .select('*')
        .eq('conversation_id', conversationId)
        .in('state', ['queued', 'running'])
        // A scheduled run owns its row inside the sweep; it is not an open
        // question the member is waiting on and must not block their next one.
        .eq('origin', 'member')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw repositoryFailure('chat.agent.openTurnForThread', error);
      return data ? toTurn(data as TurnRow) : null;
    },

    async openTurnCount(memberId) {
      const { count, error } = await supabase
        .from('agent_turns')
        .select('id', { count: 'exact', head: true })
        .eq('member_id', memberId)
        .in('state', ['queued', 'running']);
      if (error) throw repositoryFailure('chat.agent.openTurnCount', error);
      return count ?? 0;
    },

    async setConversationPhase(conversationId, phase) {
      const { error } = await supabase
        .from('chat_conversations')
        .update({
          turn_phase: phase ? JSON.stringify(phase) : null,
          turn_phase_since: phase ? new Date().toISOString() : null,
        })
        .eq('id', conversationId);
      if (error) throw repositoryFailure('chat.agent.setConversationPhase', error);
    },

    async cancelTurn(turnId, memberId) {
      const { data, error } = await supabase
        .from('agent_turns')
        .update({
          state: 'cancelled',
          settled_at: new Date().toISOString(),
          error: 'أوقف العضو الردّ.',
        })
        .eq('id', turnId)
        .eq('member_id', memberId)
        .in('state', ['queued', 'running'])
        .select('id')
        .maybeSingle();
      if (error) throw repositoryFailure('chat.agent.cancelTurn', error);
      return Boolean(data);
    },

    async recordAttempt(turnId, attempts) {
      const { error } = await supabase.from('agent_turns').update({ attempts }).eq('id', turnId);

      if (error) throw repositoryFailure('chat.agent.recordAttempt', error);
    },

    async settleTurn(turnId) {
      const { error } = await supabase
        .from('agent_turns')
        .update({
          state: 'settled',
          settled_at: new Date().toISOString(),
          partial_text: null,
          error: null,
        })
        .eq('id', turnId)
        // A member's stop is terminal: a runner finishing after it may not
        // write `settled` over the refusal the member was shown.
        .neq('state', 'cancelled');

      if (error) throw repositoryFailure('chat.agent.settleTurn', error);
    },

    async failTurn(turnId, { error: reason, partialText }) {
      const { error } = await supabase
        .from('agent_turns')
        .update({
          state: 'failed',
          settled_at: new Date().toISOString(),
          error: reason.slice(0, 500),
          partial_text: partialText.trim() ? partialText.slice(0, 20_000) : null,
        })
        .eq('id', turnId)
        .neq('state', 'cancelled');

      if (error) throw repositoryFailure('chat.agent.failTurn', error);
    },

    async enqueueVisualRender(conversationId, memberId, spec) {
      const { error } = await supabase.from('chat_visual_renders').insert({
        conversation_id: conversationId,
        member_id: memberId,
        spec,
      });

      if (error) throw repositoryFailure('chat.agent.enqueueVisualRender', error);
    },
  };
}
