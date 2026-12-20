import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { env } from '@/backend/config/env';
import { createServerSupabaseClient } from '@/backend/config/supabase-server';
import {
  createDefaultMcpConnectedAppService,
  createDefaultMcpOAuthProvider,
} from '@/backend/config/mcp';
import { createMcpBridgeSessionMinter } from '@/backend/services/mcp/bridge-session';
import { McpOAuthError } from '@/backend/services/mcp/oauth-provider';
import { encryptBridgeSession } from '@/backend/shared/mcp-token-crypto';
import { isSameOrigin, getClientIp } from '@/backend/transport/http';
import { checkRateLimitApi } from '@/backend/middleware/http';
import { jsonResult, toNextResponse } from '@/backend/transport/http-result';
import { mcpConsentRateLimitPolicy } from '@/backend/config/rate-limiter';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { MultipartTooLargeError, readMultipartWithin } from '@/backend/transport/multipart';
import { parseScopes, effectiveScopes } from '@/backend/services/mcp/scope';
import { createPlanGate } from '@/backend/config/plans';
import { OWNED_ITEMS } from '@/shared/contracts/plans.constants';
import {
  authorizationPath,
  loginRedirectUrl,
  MCP_OAUTH_FORM_MAX_BYTES,
  oauthErrorRedirect,
  noStore,
  readAuthorizationRequest,
} from '@/backend/services/mcp/oauth-http';

export const runtime = 'nodejs';

/**
 * Consent submission for the OAuth flow (RFC 6749 §4.1.2).
 *
 * Reads the user's identity from the browser cookies, mints a *dedicated*
 * Supabase session for the grant (see `bridge-session.ts` — the browser's own
 * refresh token must never be copied, it is rotated by the browser), encrypts
 * the bridge refresh token so the MCP data-plane can build a user-scoped client
 * later, and issues an authorization code (redirecting to the client's
 * redirect_uri).
 */
export async function POST(req: NextRequest) {
  const rateLimited = await checkRateLimitApi({
    ...mcpConsentRateLimitPolicy(getClientIp(req)),
  });
  if (rateLimited) return toNextResponse(rateLimited);

  // CSRF guard: only accept provably same-origin consent submissions. A
  // cross-site form can otherwise auto-submit `action=approve` with the
  // victim's session cookies and steal an authorization code (and the
  // encrypted refresh token it carries) to the attacker's redirect_uri.
  if (!isSameOrigin(req.headers)) {
    return NextResponse.json(
      { error: 'access_denied', error_description: 'Cross-site consent submission is not allowed' },
      { status: 403, headers: noStore() }
    );
  }

  let form: FormData;
  try {
    form = await readMultipartWithin(req, MCP_OAUTH_FORM_MAX_BYTES);
  } catch (error) {
    if (error instanceof MultipartTooLargeError) {
      return toNextResponse(
        jsonResult(413, { success: false, error: HTTP_FAILURE_COPY.bodyTooLarge })
      );
    }
    return NextResponse.json(
      { error: 'invalid_request', error_description: 'Malformed request body' },
      { status: 400, headers: noStore() }
    );
  }
  const action = form.get('action');
  const request = readAuthorizationRequest(form);
  const state = request.state ?? '';
  const scope = request.scope ?? '';

  const provider = createDefaultMcpOAuthProvider();
  let validated;
  try {
    validated = await provider.validateAuthorizationRequest({
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      codeChallengeMethod: request.codeChallengeMethod,
    });
  } catch (err) {
    if (!(err instanceof McpOAuthError)) throw err;
    if (err.redirectUri) {
      return oauthErrorRedirect(err.redirectUri, err.code, state, err.errorDescription);
    }
    return NextResponse.json(
      { error: err.code, error_description: err.errorDescription },
      { status: err.status, headers: noStore() }
    );
  }
  const {
    client,
    redirectUri: validatedRedirectUri,
    codeChallenge: validatedChallenge,
    codeChallengeMethod: validatedChallengeMethod,
  } = validated;

  const cookieStore = await cookies();
  const supabase = await createServerSupabaseClient(cookieStore);
  // Identity only — never the session's refresh token, which the browser keeps
  // rotating underneath us.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    // Session missing/expired — send the browser user to login and bring them
    // back to the consent page afterwards so they can re-submit their choice.
    // `env.origin`, not `req.url` (ADR-0178): a route handler has no
    // relative-Location rewrite, so this redirect left the browser on
    // https://localhost:10000.
    const loginUrl = loginRedirectUrl(env.origin, authorizationPath('/mcp/connect', request));
    return NextResponse.redirect(loginUrl, { headers: noStore() });
  }

  if (action === 'deny') {
    return oauthErrorRedirect(validatedRedirectUri, 'access_denied', state);
  }

  const requested = parseScopes(scope);
  const granted = effectiveScopes(user.email ?? null, requested);
  if (granted.length === 0) {
    return oauthErrorRedirect(
      validatedRedirectUri,
      'invalid_scope',
      state,
      'No valid scopes requested'
    );
  }

  // A grant is one connected app, so the plan's connected-app cap applies here —
  // re-consenting for a client that is already connected reuses its slot. The
  // cap is one pool shared with the outbound connections نور makes (ADR-0155),
  // and `assertOwnedItemCap` is the one place that counts it.
  //
  // Both sides of this comparison are the registration's *row id*: a grant's
  // `clientId` is the token rows' `client_id`, which `issueTokenPair` writes as
  // `client.id`, while the form's `client_id` is the public registration string
  // `getClient` resolved into that same record. Comparing the grant against the
  // public string never matched, so a reinstall, a second machine, or a client
  // that lost its token was refused at the cap instead of reusing its slot.
  const connected = await createDefaultMcpConnectedAppService().list(user.id);
  const alreadyConnected = connected.some((app) => app.clientId === client.id);
  try {
    await createPlanGate().cap(user.id, OWNED_ITEMS.mcpInboundApps, alreadyConnected ? 0 : 1);
  } catch {
    return oauthErrorRedirect(
      validatedRedirectUri,
      'access_denied',
      state,
      'Reached the plan limit for connected apps'
    );
  }

  const bridge = await createMcpBridgeSessionMinter().mint(user.email ?? '');
  if (!bridge) {
    return oauthErrorRedirect(
      validatedRedirectUri,
      'server_error',
      state,
      'Could not start a session for this connection'
    );
  }

  try {
    // Marked as ours so a later revoke may sign this session out (ADR 0023).
    const sessionEnc = encryptBridgeSession(bridge.refreshToken);
    const { code } = await provider.createAuthorizationCode({
      client,
      redirectUri: validatedRedirectUri,
      scope: granted,
      codeChallenge: validatedChallenge,
      codeChallengeMethod: validatedChallengeMethod,
      userId: user.id,
      sessionEnc,
    });
    const url = new URL(validatedRedirectUri);
    url.searchParams.set('code', code);
    if (state) url.searchParams.set('state', state);
    // 302 (not the 307 default) so the browser follows with a GET to the
    // client's callback instead of replaying the consent form POST.
    return NextResponse.redirect(url.toString(), { status: 302, headers: noStore() });
  } catch {
    return oauthErrorRedirect(validatedRedirectUri, 'server_error', state);
  }
}
