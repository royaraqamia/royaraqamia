import { createAgentActionAuditFor } from '@/backend/config/agent-action-audit';
import { AppError } from '@/backend/shared/errors';
import { AUDIT_PAGE_MAX, AUDIT_PAGE_SIZE } from '@/backend/shared/domain/agent-action-audit';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import {
  AGENT_AUDIT_OUTCOMES,
  AGENT_AUDIT_PRODUCTS,
  type AgentActionAuditListResult,
} from '@/shared/contracts/agent-action-audit';

/**
 * The account's audit read (ADR-0180 consequences, #1439).
 *
 * One page, newest first, with two optional filters. A filter the page does not
 * know is refused rather than silently widening the read into everything; the
 * page size is clamped rather than refused, the same as the memory page. Every
 * answer is account data, so it is never cached.
 */
const INVALID_REQUEST = 'الطلب غير مكتمل.';
const FAILED = 'تعذّر تحميل سجل الإجراءات. الرجاء المحاولة مرة أخرى.';

function auditFailure(error: unknown): HttpResult {
  if (error instanceof AppError) {
    return jsonResult(error.statusCode, { success: false, error: error.message });
  }
  return jsonResult(500, { success: false, error: FAILED });
}

function isOneOf(values: readonly string[], value: string | null): boolean {
  return value === null || value === 'all' || values.includes(value);
}

export async function readAgentActionAudit(
  identity: SessionIdentity,
  product: string | null,
  outcome: string | null,
  before: string | null,
  requestedLimit?: number
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      if (!isOneOf(AGENT_AUDIT_PRODUCTS, product) || !isOneOf(AGENT_AUDIT_OUTCOMES, outcome)) {
        return jsonResult(400, { success: false, error: INVALID_REQUEST });
      }

      const limit = Number.isFinite(requestedLimit)
        ? Math.min(AUDIT_PAGE_MAX, Math.max(1, Math.floor(requestedLimit as number)))
        : AUDIT_PAGE_SIZE;
      const page = await createAgentActionAuditFor(supabase).list(userId, {
        product,
        outcome,
        before,
        limit,
      });

      const body: AgentActionAuditListResult = {
        success: true,
        rows: page.rows,
        nextCursor: page.nextCursor,
      };
      return jsonResult(200, body, { headers: NO_STORE });
    },
    { mapError: auditFailure }
  );
}
