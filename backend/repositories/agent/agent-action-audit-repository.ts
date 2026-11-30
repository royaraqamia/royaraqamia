import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database, Json } from '@/backend/models/database.types';
import {
  AUDIT_PAGE_MAX,
  AUDIT_PAGE_SIZE,
  type AgentAuditCursor,
} from '@/backend/shared/domain/agent-action-audit';
import { repositoryFailure } from '@/backend/shared/repository-error';
import type { ChatAgentActionStatus } from '@/shared/contracts/chat-agent-actions';

type AuditRow = {
  args: Json;
  created_at: string;
  grant_id: string | null;
  id: string;
  result: Json | null;
  status: string;
  tier: number | null;
  tool: string;
};

/** The row before the service gives it words. Arguments are never stored again. */
export interface AgentActionAuditSource {
  id: string;
  createdAt: string;
  tool: string;
  args: Record<string, unknown>;
  status: ChatAgentActionStatus;
  result: Record<string, unknown> | null;
  grantId: string | null;
  tier: number | null;
}

export interface AgentActionAuditPageRequest {
  product?: string | null;
  outcome?: string | null;
  before?: string | null;
  limit?: number;
  /** tool name -> registry owner, built by the service from the one registry. */
  productTools?: Record<string, string>;
}

export interface AgentActionAuditPage {
  rows: AgentActionAuditSource[];
  nextCursor: string | null;
}

export interface AgentActionAuditRepository {
  list(userId: string, page?: AgentActionAuditPageRequest): Promise<AgentActionAuditPage>;
}

function asObject(value: Json | null): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function clampLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit)) return AUDIT_PAGE_SIZE;
  return Math.min(AUDIT_PAGE_MAX, Math.max(1, Math.floor(limit as number)));
}

/** Opaque to the caller: a base64url (created_at, id) pair, as on the memory page. */
function encodeCursor(cursor: AgentAuditCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(cursor: string | null | undefined): AgentAuditCursor | null {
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
    // A hand-edited cursor asks for the first page, not a 500.
  }
  return null;
}

function toSource(row: AuditRow): AgentActionAuditSource {
  return {
    id: row.id,
    createdAt: row.created_at,
    tool: row.tool,
    args: asObject(row.args) ?? {},
    status: row.status as ChatAgentActionStatus,
    result: asObject(row.result),
    grantId: row.grant_id,
    tier: row.tier,
  };
}

/**
 * The audit read (ADR-0180 consequences, #1439).
 *
 * The function does the scoping in the database, on the caller's session: it
 * refuses a user id that is not `auth.uid()`, reads only the member's own agent
 * threads and does not name a grant that belongs to someone else. The client
 * never supplies a conversation id, and the repository never uses the service
 * role — so no other member's row is reachable through this door.
 */
export function createSupabaseAgentActionAuditRepository(
  supabase: SupabaseClient<Database>
): AgentActionAuditRepository {
  return {
    async list(userId, page = {}) {
      const before = decodeCursor(page.before);
      const limit = clampLimit(page.limit);
      const product = page.product && page.product !== 'all' ? page.product : null;
      const outcome = page.outcome && page.outcome !== 'all' ? page.outcome : null;
      const productTools =
        page.productTools && Object.keys(page.productTools).length > 0
          ? (page.productTools as Json)
          : null;

      const { data, error } = await supabase.rpc('agent_action_audit_page', {
        p_user_id: userId,
        p_product: product,
        p_outcome: outcome,
        p_tool_products: productTools,
        p_before: before?.createdAt ?? null,
        p_before_id: before?.id ?? null,
        p_limit: limit + 1,
      });

      if (error) throw repositoryFailure('agent.audit.list', error);

      const rows = ((data ?? []) as AuditRow[]).slice(0, limit).map(toSource);
      const last = rows[rows.length - 1];
      return {
        rows,
        nextCursor:
          (data?.length ?? 0) > limit && last
            ? encodeCursor({ createdAt: last.createdAt, id: last.id })
            : null,
      };
    },
  };
}
