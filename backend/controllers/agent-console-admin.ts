import { createAgentConsoleService } from '@/backend/config/agent-console';
import { AppError, getErrorMessage } from '@/backend/shared/errors';
import { logger } from '@/backend/shared/logger';
import { NO_STORE } from '@/backend/transport/cache-policy';
import type { AdminIdentity } from '@/backend/transport/admin-handler';
import { mapHandlerError } from '@/backend/transport/authenticated-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import {
  AGENT_CONSOLE_PAGE_SIZE,
  AgentConsolePauseSchema,
  AgentConsoleRevokeSchema,
} from '@/shared/contracts/agent-console';

/**
 * The operator's proof surface (#1450).
 *
 * One read and exactly two writes: the deployment's run switch and a grant
 * revoke. The service has no route into a member's row beyond that revoke, and
 * every answer is `no-store` because it is another account's activity. The
 * Admin adapter decides who may call; this controller only validates the body.
 */
function adminErrorResponse(error: unknown, log: string): HttpResult {
  logger.error(log, { error: error instanceof Error ? error.message : String(error) });
  return jsonResult(
    error instanceof AppError ? error.statusCode : 500,
    { success: false, error: getErrorMessage(error) },
    { headers: NO_STORE }
  );
}

export async function readAgentConsole(
  _identity: AdminIdentity,
  query: { limit?: string | null } = {}
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = query.limit === null || query.limit === undefined ? NaN : Number(query.limit);
      const limit = Number.isFinite(parsed) ? parsed : AGENT_CONSOLE_PAGE_SIZE;
      const snapshot = await createAgentConsoleService().snapshot(limit);
      return jsonResult(200, { success: true, snapshot }, { headers: NO_STORE });
    },
    { mapError: (error) => adminErrorResponse(error, 'Failed to read agent console') }
  );
}

export async function setAgentConsolePause(
  _identity: AdminIdentity,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { paused } = AgentConsolePauseSchema.parse(body);
      await createAgentConsoleService().setPaused(paused);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: (error) => adminErrorResponse(error, 'Failed to set agent run switch') }
  );
}

export async function revokeAgentConsoleGrant(
  _identity: AdminIdentity,
  id: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const grantId = AgentConsoleRevokeSchema.parse({ id }).id;
      await createAgentConsoleService().revokeGrant(grantId);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: (error) => adminErrorResponse(error, 'Failed to revoke agent grant') }
  );
}
