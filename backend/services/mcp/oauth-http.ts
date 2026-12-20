import { NextResponse } from 'next/server';
import { McpOAuthError } from './oauth-provider';

/**
 * Shared helpers for the OAuth AS route handlers (RFC 6749 error responses,
 * RFC 7009 revoke responses, CORS headers for metadata discovery).
 */

export function oauthErrorResponse(err: unknown): NextResponse {
  if (err instanceof McpOAuthError) {
    return NextResponse.json(
      { error: err.code, error_description: err.errorDescription },
      { status: err.status, headers: noStore() }
    );
  }
  return NextResponse.json(
    { error: 'server_error', error_description: 'Internal server error' },
    { status: 500, headers: noStore() }
  );
}

export function noStore(): Record<string, string> {
  return { 'Cache-Control': 'no-store' };
}

/** The OAuth form bodies are small credentials, never files. */
export const MCP_OAUTH_FORM_MAX_BYTES = 64 * 1024;

export function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
    'Access-Control-Expose-Headers': 'WWW-Authenticate',
  };
}

export function optionsResponse(): NextResponse {
  return new NextResponse(null, { status: 204, headers: corsHeaders() });
}

/** The authorization-request parameters every OAuth door preserves. */
export const AUTHORIZATION_REQUEST_FIELDS = [
  ['response_type', 'responseType'],
  ['client_id', 'clientId'],
  ['redirect_uri', 'redirectUri'],
  ['scope', 'scope'],
  ['state', 'state'],
  ['code_challenge', 'codeChallenge'],
  ['code_challenge_method', 'codeChallengeMethod'],
] as const;

export type AuthorizationRequestParam = (typeof AUTHORIZATION_REQUEST_FIELDS)[number][0];

export interface AuthorizationRequest {
  responseType: string | null;
  clientId: string | null;
  redirectUri: string | null;
  scope: string | null;
  state: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
}

export type AuthorizationRequestSource =
  | URLSearchParams
  | FormData
  | Partial<Record<AuthorizationRequestParam, string | string[] | null | undefined>>;

function readAuthorizationParam(
  source: AuthorizationRequestSource,
  key: AuthorizationRequestParam
): string | null {
  if ('get' in source && typeof source.get === 'function') {
    const value = (source as URLSearchParams | FormData).get(key);
    return typeof value === 'string' && value.length > 0 ? value : null;
  }
  const value = (
    source as Partial<Record<AuthorizationRequestParam, string | string[] | null | undefined>>
  )[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Read the authorization-request shape once for every door. */
export function readAuthorizationRequest(source: AuthorizationRequestSource): AuthorizationRequest {
  return {
    responseType: readAuthorizationParam(source, 'response_type'),
    clientId: readAuthorizationParam(source, 'client_id'),
    redirectUri: readAuthorizationParam(source, 'redirect_uri'),
    scope: readAuthorizationParam(source, 'scope'),
    state: readAuthorizationParam(source, 'state'),
    codeChallenge: readAuthorizationParam(source, 'code_challenge'),
    codeChallengeMethod: readAuthorizationParam(source, 'code_challenge_method'),
  };
}

/** Serialize the authorization-request fields once for every door. */
export function authorizationRequestQuery(request: AuthorizationRequest): URLSearchParams {
  const query = new URLSearchParams();
  for (const [param, key] of AUTHORIZATION_REQUEST_FIELDS) {
    const value = request[key];
    if (value) query.set(param, value);
  }
  return query;
}

/** A door path carrying the original authorization-request parameters. */
export function authorizationPath(pathname: string, request: AuthorizationRequest): string {
  const query = authorizationRequestQuery(request).toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** The login URL that brings the browser back to `redirectTo` after sign-in. */
export function loginRedirectUrl(origin: string, redirectTo: string): URL {
  const url = new URL('/auth/login', origin);
  url.searchParams.set('redirect', redirectTo);
  return url;
}

/** Relative login target for server components that call next/navigation's redirect(). */
export function loginRedirectPath(redirectTo: string): string {
  return `/auth/login?redirect=${encodeURIComponent(redirectTo)}`;
}

/** Parse the `Authorization: Basic ...` header into client credentials. */
export function basicAuthCredentials(authorization: string | null): {
  clientId: string;
  clientSecret?: string;
} | null {
  if (!authorization) return null;
  const match = /^Basic\s+(.+)$/i.exec(authorization);
  if (!match) return null;
  try {
    const decoded = Buffer.from(match[1] ?? '', 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0) return null;
    return {
      clientId: decoded.slice(0, separator),
      clientSecret: decoded.slice(separator + 1) || undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Build an RFC 6749 §4.1.2.1 error redirect back to the client's redirect_uri.
 * Only call when the redirect_uri is verified to be registered for the client.
 */
export function oauthErrorRedirect(
  redirectUri: string,
  error: string,
  state: string | null,
  description?: string
): NextResponse {
  const url = new URL(redirectUri);
  url.searchParams.set('error', error);
  if (description) url.searchParams.set('error_description', description);
  if (state) url.searchParams.set('state', state);
  // 302 (not the 307 default) so the browser issues a GET to the redirect_uri,
  // as RFC 6749 §4.1.2 expects. A 307 would replay the form POST to the client.
  return NextResponse.redirect(url.toString(), { status: 302, headers: noStore() });
}
