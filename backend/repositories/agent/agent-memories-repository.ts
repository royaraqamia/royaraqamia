import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';
import {
  DEFAULT_MEMORY_SETTINGS,
  MEMORY_PAGE_MAX,
  MEMORY_PAGE_SIZE,
  type AgentMemory,
  type AgentMemoryKind,
  type AgentMemoryScope,
  type AgentMemorySettings,
  type AgentMemoryCursor,
} from '@/backend/shared/domain/agent-memory';

type MemoryRow = Database['public']['Tables']['agent_memories']['Row'];
type SettingsRow = Database['public']['Tables']['agent_memory_settings']['Row'];

/**
 * The fact store's data access (ADR-0182 decisions 2, 6 and 7, #1509; #1936).
 *
 * Three rules are structural here rather than remembered:
 *
 * - **The member's own session is the client.** Every query is written as the
 *   caller, and every one also filters `user_id` explicitly: RLS is the
 *   boundary, and the filter is what keeps a service-role caller (extraction
 *   writes with #1511) from being able to name somebody else by accident.
 * - **The page is a page.** `list` asks for one row past the limit through
 *   `agent_memory_page`, so a store of a thousand facts answers fifty and a
 *   cursor, never a thousand rows. `all` walks that page for the export.
 * - **A repeat is the same fact.** `uq_agent_memories_fact_key` refuses a
 *   second live row with the same key, and `insert` answers the row that exists
 *   instead of raising: the member saying "remember the 15th" twice did not ask
 *   for two memories. The duplicate is one indexed RPC, not a `list()`.
 *
 * `deleted_at` is a soft delete, so every read narrows to live rows and the
 * unique indexes only guard what recall may still inject.
 */

export interface AgentMemoryWrite {
  userId: string;
  text: string;
  scope: AgentMemoryScope;
  product: string | null;
  threadId: string | null;
  kind: AgentMemoryKind;
  sourceTurnId: string | null;
  confidence: number;
}

export interface AgentMemoryPatch {
  text?: string;
  kind?: AgentMemoryKind;
}

export interface AgentMemoryPageRequest {
  /** Opaque cursor the previous page answered. Null is the first page. */
  before?: string | null;
  limit?: number;
}

export interface AgentMemoryPage {
  facts: AgentMemory[];
  /** Null when the page was the last one. */
  nextCursor: string | null;
}

export interface AgentMemoryRepository {
  /** One keyset page of the member's live facts, newest first. */
  list(userId: string, page?: AgentMemoryPageRequest): Promise<AgentMemoryPage>;
  /** Every live fact, walked a page at a time: the export's read, not the page's. */
  all(userId: string): Promise<AgentMemory[]>;
  find(userId: string, id: string): Promise<AgentMemory | null>;
  /** Answers the existing live row when the fact is already saved. */
  insert(input: AgentMemoryWrite): Promise<AgentMemory>;
  update(userId: string, id: string, patch: AgentMemoryPatch): Promise<AgentMemory | null>;
  /**
   * Soft-deletes the row and deletes its vector, in one transaction
   * (`agent_memory_forget`). Answers whether a live fact was forgotten.
   */
  forget(id: string): Promise<boolean>;
  /** The same for every live thread fact of one conversation; answers how many. */
  forgetThread(threadId: string): Promise<number>;
  /** The member's switches, with the defaults when they have never set any. */
  settings(userId: string): Promise<AgentMemorySettings>;
  /** Writes only the switches given, and answers every one of them. */
  saveSettings(userId: string, patch: Partial<AgentMemorySettings>): Promise<AgentMemorySettings>;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

/** The cap trigger's own SQLSTATE: the write path rolls off and retries once. */
function isPlanCapRefusal(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'PL001'
  );
}

function clampLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit)) return MEMORY_PAGE_SIZE;
  return Math.min(MEMORY_PAGE_MAX, Math.max(1, Math.floor(limit as number)));
}

/** The cursor is opaque to the client: a base64url (created_at, id) pair. */
function encodeCursor(cursor: AgentMemoryCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(cursor: string | null | undefined): AgentMemoryCursor | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'createdAt' in parsed &&
      'id' in parsed &&
      typeof parsed.createdAt === 'string' &&
      typeof parsed.id === 'string'
    ) {
      return { createdAt: parsed.createdAt, id: parsed.id };
    }
  } catch {
    // A hand-edited cursor is a request for the first page, not a 500.
  }
  return null;
}

function toMemory(row: MemoryRow): AgentMemory {
  return {
    id: row.id,
    scope: row.scope as AgentMemoryScope,
    product: row.product,
    threadId: row.thread_id,
    kind: row.kind as AgentMemoryKind,
    text: row.text,
    sourceTurnId: row.source_turn_id,
    confidence: Number(row.confidence),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSettings(row: SettingsRow | null): AgentMemorySettings {
  if (!row) return DEFAULT_MEMORY_SETTINGS;
  return {
    account: row.account_enabled,
    product: row.product_enabled,
    thread: row.thread_enabled,
  };
}

export function createSupabaseAgentMemoriesRepository(
  supabase: SupabaseClient<Database>
): AgentMemoryRepository {
  async function list(userId: string, page: AgentMemoryPageRequest = {}): Promise<AgentMemoryPage> {
    const before = decodeCursor(page.before);
    const limit = clampLimit(page.limit);
    const { data, error } = await supabase.rpc('agent_memory_page', {
      p_user_id: userId,
      p_before: before?.createdAt ?? null,
      p_before_id: before?.id ?? null,
      // The extra row is the proof that another page exists; it is not drawn.
      p_limit: limit + 1,
    });

    if (error) throw repositoryFailure('agent.memories.list', error);

    const rows = (data ?? []) as MemoryRow[];
    const facts = rows.slice(0, limit).map(toMemory);
    const last = facts[facts.length - 1];
    return {
      facts,
      nextCursor:
        rows.length > limit && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null,
    };
  }

  async function all(userId: string): Promise<AgentMemory[]> {
    const facts: AgentMemory[] = [];
    let before: string | null = null;
    do {
      const page = await list(userId, { before, limit: MEMORY_PAGE_MAX });
      facts.push(...page.facts);
      before = page.nextCursor;
    } while (before);
    return facts;
  }

  /** The row the insert was refused for: same key, same text, still live. */
  async function findDuplicate(input: AgentMemoryWrite): Promise<AgentMemory | null> {
    const { data, error } = await supabase.rpc('agent_memory_find_duplicate', {
      p_user_id: input.userId,
      p_scope: input.scope,
      p_product: input.product,
      p_thread_id: input.threadId,
      p_kind: input.kind,
      p_text: input.text,
    });

    if (error) throw repositoryFailure('agent.memories.findDuplicate', error);
    // The RPC answers a table row, in the database's own column names. No row
    // is an answer when the key did not match a live fact.
    const found = data as MemoryRow | null;
    return found?.id ? toMemory(found) : null;
  }

  /** The member's switches, or the defaults when they have never set any. */
  async function readSettings(userId: string): Promise<AgentMemorySettings> {
    const { data, error } = await supabase
      .from('agent_memory_settings')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw repositoryFailure('agent.memories.settings', error);
    return toSettings(data);
  }

  const insertRow = (input: AgentMemoryWrite) =>
    supabase
      .from('agent_memories')
      .insert({
        user_id: input.userId,
        text: input.text,
        scope: input.scope,
        product: input.product,
        thread_id: input.threadId,
        kind: input.kind,
        source_turn_id: input.sourceTurnId,
        confidence: input.confidence,
      })
      .select('*')
      .single();

  return {
    list,
    all,

    async find(userId, id) {
      const { data, error } = await supabase
        .from('agent_memories')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .is('deleted_at', null)
        .maybeSingle();

      if (error) throw repositoryFailure('agent.memories.find', error);
      return data ? toMemory(data) : null;
    },

    async insert(input) {
      let result = await insertRow(input);

      if (!result.error && result.data) return toMemory(result.data);

      if (isUniqueViolation(result.error)) {
        const existing = await findDuplicate(input);
        if (existing) return existing;
        throw repositoryFailure('agent.memories.insert', result.error);
      }

      if (isPlanCapRefusal(result.error)) {
        // The cap trigger is the authority; the write path frees exactly the
        // slots the incoming fact needs and offers the row again once.
        const room = await supabase.rpc('agent_memory_make_room', {
          p_user_id: input.userId,
          p_incoming: 1,
        });
        if (room.error) throw repositoryFailure('agent.memories.makeRoom', room.error);

        result = await insertRow(input);
        if (!result.error && result.data) return toMemory(result.data);
        if (isUniqueViolation(result.error)) {
          const existing = await findDuplicate(input);
          if (existing) return existing;
        }
      }

      throw repositoryFailure('agent.memories.insert', result.error);
    },

    async update(userId, id, patch) {
      const changes: { text?: string; kind?: AgentMemoryKind } = {};
      if (patch.text !== undefined) changes.text = patch.text;
      if (patch.kind !== undefined) changes.kind = patch.kind;

      const { data, error } = await supabase
        .from('agent_memories')
        .update(changes)
        .eq('id', id)
        .eq('user_id', userId)
        .is('deleted_at', null)
        .select('*')
        .maybeSingle();

      if (error) throw repositoryFailure('agent.memories.update', error);
      return data ? toMemory(data) : null;
    },

    async forget(id) {
      // One call, two statements, one transaction: the vector cannot outlive the
      // fact it describes (ADR-0182 decision 6). The member is not an argument —
      // the function reads `auth.uid()` from the caller's own session and touches
      // no other member's row.
      const { data, error } = await supabase.rpc('agent_memory_forget', { p_memory_id: id });

      if (error) throw repositoryFailure('agent.memories.forget', error);
      return data === true;
    },

    async forgetThread(threadId) {
      const { data, error } = await supabase.rpc('agent_memory_forget_thread', {
        p_thread_id: threadId,
      });

      if (error) throw repositoryFailure('agent.memories.forgetThread', error);
      return typeof data === 'number' ? data : 0;
    },

    async settings(userId) {
      return readSettings(userId);
    },

    async saveSettings(userId, patch) {
      const current = await readSettings(userId);
      const next: AgentMemorySettings = { ...current, ...patch };

      const { data, error } = await supabase
        .from('agent_memory_settings')
        .upsert(
          {
            user_id: userId,
            account_enabled: next.account,
            product_enabled: next.product,
            thread_enabled: next.thread,
          },
          { onConflict: 'user_id' }
        )
        .select('*')
        .single();

      if (error) throw repositoryFailure('agent.memories.saveSettings', error);
      return toSettings(data);
    },
  };
}
