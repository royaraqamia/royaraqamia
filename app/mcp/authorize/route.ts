import { NextResponse } from 'next/server';
import { env } from '@/backend/config/env';
import { createServerSupabaseClient } from '@/backend/config/supabase-server';
import { createDefaultMcpOAuthProvider } from '@/backend/config/mcp';
import { McpOAuthError } from '@/backend/services/mcp/oauth-provider';
import {
  authorizationPath,
  loginRedirectUrl,
  oauthErrorRedirect,
  noStore,
  readAuthorizationRequest,
} from '@/backend/services/mcp/oauth-http';
import { mcpAuthorizeRateLimitPolicy } from '@/backend/config/rate-limiter';
import { logger } from '@/backend/shared/logger';
import { defineStreamRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';

/**
 * OAuth 2.1 authorization endpoint (RFC 6749 §4.1.1).
 *
 * Validates the authorization request, requires the browser user to be signed
 * in, and forwards to the consent page (`/mcp/connect`) with the original
 * params preserved. The consent page handles approve/deny.
 */
export const GET = defineStreamRoute(
  { who: 'public', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    limiters: { ip: (ip) => mcpAuthorizeRateLimitPolicy(ip) },
    handler: async ({ request }) => {
      const params = request.nextUrl.searchParams;
      const authRequest = readAuthorizationRequest(params);

      // Resolve and validate the request through the one OAuth policy before any
      // redirect (RFC 6749 §4.1.2.1): the error carries the redirect target only
      // when that target is registered for the client.
      const provider = createDefaultMcpOAuthProvider();
      try {
        await provider.validateAuthorizationRequest({
          clientId: authRequest.clientId,
          redirectUri: authRequest.redirectUri,
          responseType: authRequest.responseType,
          codeChallenge: authRequest.codeChallenge,
          codeChallengeMethod: authRequest.codeChallengeMethod,
        });
      } catch (err) {
        if (!(err instanceof McpOAuthError)) throw err;
        if (err.registeredRedirectUris) {
          // The client's own values, so a report like this one is a log query rather
          // than a dig through the client's credential store. A redirect target is the
          // client's, not a secret; the list is the registration it is being held to.
          logger.warn('MCP authorize refused an unregistered redirect_uri', {
            clientId: authRequest.clientId,
            redirectUri: authRequest.redirectUri,
            registered: err.registeredRedirectUris.slice(0, 5),
          });
        }
        if (err.redirectUri) {
          return oauthErrorRedirect(
            err.redirectUri,
            err.code,
            authRequest.state,
            err.errorDescription
          );
        }
        return NextResponse.json(
          { error: err.code, error_description: err.errorDescription },
          { status: err.status, headers: noStore() }
        );
      }

      // Browser user must be signed in before consent is shown.
      const supabase = await createServerSupabaseClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        // The base is `env.origin`, not `req.url` (ADR-0178): a route handler has no
        // relative-Location rewrite, so `req.url` sent the browser to
        // https://localhost:10000/auth/login and the flow died there.
        const loginUrl = loginRedirectUrl(
          env.origin,
          authorizationPath(request.nextUrl.pathname, authRequest)
        );
        return NextResponse.redirect(loginUrl, { headers: noStore() });
      }

      // Forward to the consent page with the full original query preserved.
      const consentUrl = new URL(authorizationPath('/mcp/connect', authRequest), env.origin);
      return NextResponse.redirect(consentUrl, { headers: noStore() });
    },
  }
);
