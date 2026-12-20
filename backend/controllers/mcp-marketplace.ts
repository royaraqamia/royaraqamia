import { z } from 'zod';

import {
  createDefaultMcpConnectService,
  createDefaultMcpConnectionService,
  mcpCallbackUrl,
} from '@/backend/config/mcp';
import { env } from '@/backend/config/env';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { isSameOrigin } from '@/backend/transport/http';
import { forbidden } from '@/backend/transport/refusal';
import { McpConnectError } from '@/backend/services/mcp/marketplace/connect-service';
import { ACCOUNT_CONNECTED_APPS_SERVER_COPY } from '@/backend/services/mcp/marketplace/connected-apps-copy';
import { MCP_CONNECTION_SERVER_COPY } from '@/backend/services/mcp/marketplace/connection-copy';
import { MCP_STORE_SERVER_COPY } from '@/backend/services/mcp/marketplace/store-copy';
import { McpRemoteError } from '@/backend/shared/domain/mcp-remote';
import { logger } from '@/backend/shared/logger';
import {
  McpApiKeySchema,
  McpConnectionToolUpdateSchema,
  McpConnectionUpdateSchema,
  type McpConnectionActionResult,
  type McpConnectionDetailResult,
  type McpConnectionListResult,
  type McpStartResultEnvelope,
} from '@/shared/contracts/mcp-marketplace';

/**
 * The marketplace's write surface: start a connection, and finish one.
 *
 * Both are deliberately thin. The flow, the egress policy and the encryption
 * live in `backend/services/mcp/marketplace` and
 * `backend/clients/mcp-remote`; this file resolves the member, refuses a
 * cross-origin start, and turns a refusal into a sentence rather than a stack.
 */

const StartBodySchema = z.strictObject({
  registryName: z.string().trim().min(1).max(200),
  /**
   * The key the member pasted for an `api_key` row (#1269). It travels in the
   * request body, never in a URL; it is encrypted before it touches a row and it
   * is not echoed in the answer.
   */
  apiKey: McpApiKeySchema.optional(),
});

/** `/mcp/apps` is the marketplace; the tab is state, and the screen maps a code. */
const MARKETPLACE_PATH = '/mcp/apps';

function appUrl(path: string, search: Record<string, string> = {}): string {
  const url = new URL(path, env.origin);
  for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
  return url.toString();
}

/** Where a signed-out callback lands, so the seam answers a redirect, not a 401. */
export function mcpCallbackSignedOut(): HttpResult {
  return {
    status: 303,
    redirect: appUrl(MARKETPLACE_PATH, { tab: 'apps', connect: 'signin' }),
  };
}

export async function startMcpConnection(
  identity: SessionIdentity,
  headers: Headers,
  body: unknown
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      let parsed: z.infer<typeof StartBodySchema>;
      try {
        parsed = StartBodySchema.parse(body ?? {});
      } catch {
        return jsonResult(400, {
          success: false,
          code: 'invalid_request',
          error: 'طلب غير صالح',
        });
      }

      try {
        const started = await createDefaultMcpConnectService().start({
          userId,
          registryName: parsed.registryName,
          redirectUri: mcpCallbackUrl(),
          ...(parsed.apiKey ? { apiKey: parsed.apiKey } : {}),
        });
        return jsonResult(
          200,
          { success: true, data: started },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      } catch (error) {
        if (error instanceof McpConnectError) {
          /*
            The service's failure name is the code the screen maps to a
            sentence (ADR-0279, #2477). `error` travels beside it for the
            readers that are not a screen — an MCP client, the logs, an older
            app — so a reworded sentence cannot change what a member reads.
          */
          const status = error.failure === 'plan_limit' ? 402 : 400;
          return jsonResult(status, {
            success: false,
            code: error.failure,
            error: error.message,
          } satisfies McpStartResultEnvelope);
        }
        if (error instanceof McpRemoteError) {
          return jsonResult(502, { success: false, error: error.message });
        }
        logger.warn('MCP marketplace: start failed', { error: String(error) });
        return jsonResult(500, { success: false, error: MCP_STORE_SERVER_COPY.connectFailed });
      }
    },
    { whenFailed: { success: false, error: 'تعذّر بدء الربط.' } }
  );
}

/**
 * The provider's redirect back. It answers with a redirect in every case,
 * including failure: the member is looking at a browser tab that a stranger's
 * consent page sent them to, and a JSON body there is a dead end.
 */
export async function completeMcpConnection(
  identity: SessionIdentity,
  params: URLSearchParams
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      const state = params.get('state') ?? '';
      const code = params.get('code') ?? '';
      const denied = params.get('error');

      if (denied) {
        return {
          status: 303,
          redirect: appUrl(MARKETPLACE_PATH, { tab: 'apps', connect: 'denied' }),
        };
      }
      if (!state || !code) {
        return {
          status: 303,
          redirect: appUrl(MARKETPLACE_PATH, { tab: 'apps', connect: 'invalid' }),
        };
      }

      try {
        const { connectionId } = await createDefaultMcpConnectService().complete({
          userId,
          state,
          code,
        });
        // A consent that worked lands on the connection's own screen, not on the
        // list: the post-connect screen is where "on" is explained while the
        // member can still switch it down (ADR-0155, decision 9).
        return {
          status: 303,
          redirect: appUrl(`${MARKETPLACE_PATH}/${connectionId}`, { connect: 'done' }),
        };
      } catch (error) {
        const reason =
          error instanceof McpConnectError
            ? error.failure
            : error instanceof McpRemoteError
              ? error.failure
              : 'failed';
        if (!(error instanceof McpConnectError)) {
          logger.warn('MCP marketplace: callback failed', { reason, error: String(error) });
        }
        /*
          A failure the store tab knows lands in `?connect=` as its code, which
          is the same word the start route answers in `code` (ADR-0279, #2477);
          an unknown one lands as `error` and the screen draws its generic
          sentence. The code used to ride a second `reason` parameter that
          nothing read, which is how two failing keys of the tab's map stayed
          dead while a plan-cap refusal showed the generic sentence.
        */
        return {
          status: 303,
          redirect: appUrl(MARKETPLACE_PATH, {
            tab: 'apps',
            connect: error instanceof McpConnectError ? reason : 'error',
          }),
        };
      }
    },
    {
      whenFailed: { success: false, error: 'تعذّر إتمام الربط.' },
    }
  );
}

/**
 * The member's own connections (phase 3 / #1224): the list behind the outbound
 * tab, one connection with its tools, and the four writes a screen offers.
 *
 * Reads answer with `data` or an `error`, never an empty list on failure: on a
 * permissions screen "nothing is connected" and "we could not tell you" must not
 * look the same. Writes refuse a cross-origin caller, as every account write
 * does, and an id the member does not own is a 404 rather than a permission
 * error — the two are the same answer to someone probing.
 */

/** A JSON body, parsed or `400`. Shared by the three writes below. */
function parseBody<T>(schema: z.ZodType<T>, body: unknown): T | null {
  try {
    const parsed = schema.safeParse(body === undefined ? {} : body);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function listMcpConnections(identity: SessionIdentity): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      const data = await createDefaultMcpConnectionService().list(userId);
      return jsonResult(200, { success: true, data } satisfies McpConnectionListResult, {
        headers: { 'Cache-Control': 'no-store' },
      });
    },
    { whenFailed: { success: false, error: MCP_STORE_SERVER_COPY.connectionsFailed } }
  );
}

export async function getMcpConnection(
  identity: SessionIdentity,
  connectionId: string
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      const connection = await createDefaultMcpConnectionService().detail(userId, connectionId);
      if (!connection) {
        return jsonResult(404, {
          success: false,
          code: 'connection_not_found',
          error: 'هذا التطبيق غير مرتبط بحسابك.',
        } satisfies McpConnectionDetailResult);
      }
      return jsonResult(
        200,
        { success: true, data: connection } satisfies McpConnectionDetailResult,
        { headers: { 'Cache-Control': 'no-store' } }
      );
    },
    { whenFailed: { success: false, error: MCP_CONNECTION_SERVER_COPY.detailFailed } }
  );
}

export async function updateMcpConnection(
  identity: SessionIdentity,
  connectionId: string,
  headers: Headers,
  body: unknown
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = parseBody(McpConnectionUpdateSchema, body);
      if (!parsed) {
        return jsonResult(400, {
          success: false,
          code: 'invalid_request',
          error: 'طلب غير صالح',
        });
      }

      const { apiKey, ...patch } = parsed;

      /*
        The two writes a body can carry are deliberately apart: the patch is the
        member's own settings and the service that owns them, while the key is a
        credential the connect service owns (it encrypts, then re-reads the tool
        list). A body with only a key skips the first entirely, and the key write
        does its own ownership check.
      */
      if (Object.keys(patch).length > 0) {
        const updated = await createDefaultMcpConnectionService().update(
          userId,
          connectionId,
          patch
        );
        if (!updated) {
          return jsonResult(404, {
            success: false,
            code: 'connection_not_found',
            error: 'هذا التطبيق غير مرتبط بحسابك.',
          } satisfies McpConnectionActionResult);
        }
      }

      if (apiKey !== undefined) {
        try {
          await createDefaultMcpConnectService().replaceApiKey({
            userId,
            connectionId,
            apiKey,
          });
        } catch (error) {
          if (error instanceof McpConnectError) {
            return jsonResult(error.failure === 'unknown_app' ? 404 : 400, {
              success: false,
              code: error.failure,
              error: error.message,
            } satisfies McpConnectionActionResult);
          }
          throw error;
        }
      }

      return jsonResult(200, { success: true } satisfies McpConnectionActionResult, {
        headers: { 'Cache-Control': 'no-store' },
      });
    },
    { whenFailed: { success: false, error: MCP_CONNECTION_SERVER_COPY.saveFailed } }
  );
}

export async function disconnectMcpConnection(
  identity: SessionIdentity,
  connectionId: string,
  headers: Headers
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const removed = await createDefaultMcpConnectionService().disconnect(userId, connectionId);
      if (!removed) {
        return jsonResult(404, {
          success: false,
          code: 'connection_not_found',
          error: 'هذا التطبيق غير مرتبط بحسابك.',
        } satisfies McpConnectionActionResult);
      }

      return jsonResult(200, { success: true } satisfies McpConnectionActionResult);
    },
    { whenFailed: { success: false, error: ACCOUNT_CONNECTED_APPS_SERVER_COPY.disconnectFailed } }
  );
}

export async function updateMcpConnectionTool(
  identity: SessionIdentity,
  connectionId: string,
  headers: Headers,
  body: unknown
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden();
      }

      const parsed = parseBody(McpConnectionToolUpdateSchema, body);
      if (!parsed) {
        return jsonResult(400, {
          success: false,
          code: 'invalid_request',
          error: 'طلب غير صالح',
        });
      }

      const result = await createDefaultMcpConnectionService().setTool(
        userId,
        connectionId,
        parsed.toolName,
        parsed.enabled
      );

      if (result === 'missing') {
        return jsonResult(404, {
          success: false,
          code: 'connection_not_found',
          error: 'هذا التطبيق غير مرتبط بحسابك.',
        } satisfies McpConnectionActionResult);
      }
      if (result === 'unknown_tool') {
        return jsonResult(404, {
          success: false,
          code: 'tool_not_found',
          error: 'هذه الأداة لم تعد في التطبيق.',
        } satisfies McpConnectionActionResult);
      }

      return jsonResult(200, { success: true } satisfies McpConnectionActionResult);
    },
    { whenFailed: { success: false, error: MCP_CONNECTION_SERVER_COPY.toolFailed } }
  );
}
