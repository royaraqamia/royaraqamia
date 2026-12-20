import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';
import type { ChatAgentEvent } from '@/shared/contracts/chat';

type EventRow = Database['public']['Tables']['agent_turn_events']['Row'];

/**
 * One frame in a turn's durable buffer (ADR-0233 decision 4).
 *
 * `seq` is the SSE cursor: the runner appends, the reader asks for everything
 * after the id it last saw. The payload is the same `ChatAgentEvent` the old
 * request-bound stream wrote, so a client needs one decoder for both replay and
 * tail rather than a second payload shape for the buffer.
 */
export interface AgentTurnEventRecord {
  seq: number;
  turnId: string;
  kind: ChatAgentEvent['type'];
  event: ChatAgentEvent;
  createdAt: string;
}

export interface AgentTurnEventTail {
  events: AgentTurnEventRecord[];
  turnState: string | null;
}

export interface AgentTurnEventsRepository {
  /** Appends one event and returns its cursor. */
  append(turnId: string, event: ChatAgentEvent): Promise<number>;
  /** Every event after the cursor, in order, for replay and for a tail. */
  readAfter(turnId: string, afterSeq: number, limit?: number): Promise<AgentTurnEventRecord[]>;
  /** The newest cursor of a turn, or 0 when it has no events yet. */
  latestSeq(turnId: string): Promise<number>;
  /** One round trip: events after the cursor plus the turn's state (ADR-0292). */
  readTail(turnId: string, afterSeq: number, limit?: number): Promise<AgentTurnEventTail>;
}

function toRecord(row: EventRow): AgentTurnEventRecord {
  return {
    seq: row.seq,
    turnId: row.turn_id,
    kind: row.kind as ChatAgentEvent['type'],
    event: row.payload as unknown as ChatAgentEvent,
    createdAt: row.created_at,
  };
}

export function createSupabaseAgentTurnEventsRepository(
  supabase: SupabaseClient<Database>
): AgentTurnEventsRepository {
  return {
    async append(turnId, event) {
      const { data, error } = await supabase
        .from('agent_turn_events')
        .insert({ turn_id: turnId, kind: event.type, payload: event as never })
        .select('seq')
        .single();
      if (error) throw repositoryFailure('chat.agent.appendEvent', error);
      return data.seq;
    },

    async readAfter(turnId, afterSeq, limit = 500) {
      const { data, error } = await supabase
        .from('agent_turn_events')
        .select('*')
        .eq('turn_id', turnId)
        .gt('seq', afterSeq)
        .order('seq', { ascending: true })
        .limit(Math.max(1, Math.min(limit, 1000)));
      if (error) throw repositoryFailure('chat.agent.readAfter', error);
      return (data ?? []).map(toRecord);
    },

    async latestSeq(turnId) {
      const { data, error } = await supabase
        .from('agent_turn_events')
        .select('seq')
        .eq('turn_id', turnId)
        .order('seq', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw repositoryFailure('chat.agent.latestSeq', error);
      return data?.seq ?? 0;
    },

    async readTail(turnId, afterSeq, limit = 500) {
      const { data, error } = await supabase.rpc('read_agent_turn_tail', {
        p_turn_id: turnId,
        p_after_seq: afterSeq,
        p_limit: Math.max(1, Math.min(limit, 1000)),
      });
      if (error) throw repositoryFailure('chat.agent.readTail', error);
      const row = Array.isArray(data) ? data[0] : data;
      const rows = Array.isArray(row?.events) ? (row.events as unknown as EventRow[]) : [];
      return {
        events: rows.map(toRecord),
        turnState: row?.turn_state ?? null,
      };
    },
  };
}
