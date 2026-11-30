import type {
  AgentActionAuditRow,
  AgentAuditOutcomeFilter,
  AgentAuditProductFilter,
} from '@/shared/contracts/agent-action-audit';
import { request } from '@/frontend/transport/http';

/**
 * The audit page's transport (ADR-0180 consequences, #1439).
 *
 * One route, one shape: the app will decode the same contract when it draws
 * this list. The cursor is opaque and sent back byte for byte.
 */
export const AGENT_AUDIT_PATH = '/api/account/assistant/audit';

export async function getAgentActionAudit(input: {
  product?: AgentAuditProductFilter;
  outcome?: AgentAuditOutcomeFilter;
  before?: string | null;
}): Promise<{ rows: AgentActionAuditRow[]; nextCursor: string | null }> {
  const params = new URLSearchParams();
  if (input.product && input.product !== 'all') params.set('product', input.product);
  if (input.outcome && input.outcome !== 'all') params.set('outcome', input.outcome);
  if (input.before) params.set('before', input.before);

  const query = params.toString();
  const result = await request<{
    success: boolean;
    rows?: AgentActionAuditRow[];
    nextCursor?: string | null;
    error?: string;
  }>(`${AGENT_AUDIT_PATH}${query ? `?${query}` : ''}`, { cache: 'no-store' });

  return { rows: result.rows ?? [], nextCursor: result.nextCursor ?? null };
}
