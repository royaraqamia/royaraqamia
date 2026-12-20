import { McpOAuthError } from '@/backend/services/mcp/oauth-provider';
import { isValidMcpRedirectUri } from '@/backend/services/mcp/redirect-uri';
import { createDefaultMcpOAuthProvider } from '@/backend/config/mcp';
import { generateOpaqueToken } from '@/backend/shared/mcp-token-crypto';
import { parseScopes } from '@/backend/services/mcp/scope';
import { noStore } from '@/backend/services/mcp/oauth-http';
import { mcpRegisterRateLimitPolicy } from '@/backend/config/rate-limiter';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * OAuth 2.0 Dynamic Client Registration endpoint (RFC 7591).
 *
 * Registers a public client (PKCE, token_endpoint_auth_method "none") or a
 * confidential client (client_secret_post / client_secret_basic) and returns
 * the client_id / client_secret to the caller. The MCP SDK performs this
 * automatically before the first authorization request.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => mcpRegisterRateLimitPolicy(ip) },
    handler: async ({ body }): Promise<HttpResult> => {
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResult(
          400,
          {
            error: 'invalid_client_metadata',
            error_description: 'Request body must be valid JSON',
          },
          { headers: noStore() }
        );
      }
      const payload = body as Record<string, unknown>;

      const redirectUris = payload.redirect_uris;
      if (
        !Array.isArray(redirectUris) ||
        redirectUris.length === 0 ||
        !redirectUris.every((u) => typeof u === 'string')
      ) {
        return jsonResult(
          400,
          {
            error: 'invalid_redirect_uri',
            error_description: 'redirect_uris must be a non-empty array of URLs',
          },
          { headers: noStore() }
        );
      }

      // ADR 0022: https only, with a local-development exception. Non-web schemes
      // (native app redirect hops, javascript:, etc.) are rejected outright.
      if (!redirectUris.every((u) => isValidMcpRedirectUri(u as string))) {
        return jsonResult(
          400,
          {
            error: 'invalid_redirect_uri',
            error_description:
              'redirect_uris must use https (or http://localhost / 127.0.0.1 / [::1] for local development)',
          },
          { headers: noStore() }
        );
      }

      const authMethod =
        payload.token_endpoint_auth_method === 'client_secret_post' ||
        payload.token_endpoint_auth_method === 'client_secret_basic'
          ? (payload.token_endpoint_auth_method as 'client_secret_post' | 'client_secret_basic')
          : 'none';

      const clientName = typeof payload.client_name === 'string' ? payload.client_name : null;
      const scopes = parseScopes(typeof payload.scope === 'string' ? payload.scope : undefined);

      const provider = createDefaultMcpOAuthProvider();
      const clientId = generateOpaqueToken(16);
      const clientSecret = authMethod === 'none' ? undefined : generateOpaqueToken(32);

      try {
        const client = await provider.registerClient({
          clientId,
          clientName,
          redirectUris,
          clientSecret,
          scopes,
        });

        return jsonResult(
          201,
          {
            client_id: client.client_id,
            client_secret: clientSecret,
            client_id_issued_at: Math.floor(Date.now() / 1000),
            client_name: client.client_name,
            redirect_uris: client.redirect_uris,
            token_endpoint_auth_method: authMethod,
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            scope: client.scopes.join(' '),
          },
          { headers: noStore() }
        );
      } catch (err) {
        if (err instanceof McpOAuthError) {
          return jsonResult(
            err.status,
            { error: err.code, error_description: err.errorDescription },
            { headers: noStore() }
          );
        }
        return jsonResult(
          500,
          { error: 'server_error', error_description: 'Internal server error' },
          { headers: noStore() }
        );
      }
    },
  }
);
