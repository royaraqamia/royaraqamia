import { createDefaultMcpConnectedAppService } from '@/backend/config/mcp';
import { ACCOUNT_CONNECTED_APPS_SERVER_COPY } from '@/backend/services/mcp/marketplace/connected-apps-copy';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { isSameOrigin } from '@/backend/transport/http';
import { forbidden } from '@/backend/transport/refusal';
import type {
  McpConnectedAppActionResult,
  McpConnectedAppListResult,
} from '@/shared/contracts/mcp-connected-apps';

/**
 * The account area's "connected apps" surface: which MCP clients reach the
 * signed-in user's data, and how to disconnect one without signing out of the
 * site.
 *
 * RFC 7009 `/mcp/revoke` cannot serve this. It authenticates the OAuth *client*
 * (client_id + client_secret) and derives the user from the token presented, so
 * a user has no way to address a grant they own but hold no secret for.
 */

export async function listMcpConnectedApps(identity: SessionIdentity): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      const data = await createDefaultMcpConnectedAppService().list(userId);
      return jsonResult(200, { success: true, data } satisfies McpConnectedAppListResult);
    },
    { whenFailed: { success: false, error: ACCOUNT_CONNECTED_APPS_SERVER_COPY.failed } }
  );
}

/**
 * Disconnects one client. An id that matches nothing the user holds succeeds
 * silently: the outcome the caller asked for — that client is not connected — is
 * already true, and answering differently would let one user probe for another's
 * client_ids.
 */
export async function disconnectMcpConnectedApp(
  identity: SessionIdentity,
  clientId: string,
  headers: Headers
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createDefaultMcpConnectedAppService().disconnect(userId, clientId);
      return jsonResult(200, { success: true } satisfies McpConnectedAppActionResult);
    },
    { whenFailed: { success: false, error: ACCOUNT_CONNECTED_APPS_SERVER_COPY.disconnectFailed } }
  );
}

/** Disconnects every MCP client the user has. Leaves their site session alone. */
export async function disconnectAllMcpConnectedApps(
  identity: SessionIdentity,
  headers: Headers
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      await createDefaultMcpConnectedAppService().disconnectAll(userId);
      return jsonResult(200, { success: true } satisfies McpConnectedAppActionResult);
    },
    { whenFailed: { success: false, error: 'تعذّر فصل التَّطبيقات.' } }
  );
}
