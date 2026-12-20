import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { NextRequest, NextResponse } from 'next/server';
import type { McpOAuthRepository } from '@/backend/repositories/mcp/mcp-oauth-repository';
import { env } from '@/backend/config/env';

const mocks = vi.hoisted(() => ({
  getClient: vi.fn(),
  saveAuthCode: vi.fn(),
  getUser: vi.fn(),
  getSession: vi.fn(),
  checkRateLimitApi: vi.fn(),
}));

vi.mock('@/backend/middleware/http', () => ({ checkRateLimitApi: mocks.checkRateLimitApi }));

// The route runs the real OAuth provider against the mocked store, so these
// specs exercise the shared authorization-request policy, not a copy of it.
vi.mock('@/backend/config/mcp', async () => {
  const { createMcpOAuthProvider } = await vi.importActual<
    typeof import('@/backend/services/mcp/oauth-provider')
  >('@/backend/services/mcp/oauth-provider');
  return {
    createDefaultMcpOAuthProvider: () =>
      createMcpOAuthProvider({
        repo: {
          getClient: mocks.getClient,
          saveAuthCode: mocks.saveAuthCode,
        } as unknown as McpOAuthRepository,
      }),
  };
});

vi.mock('@/backend/config/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    auth: { getUser: () => mocks.getUser(), getSession: () => mocks.getSession() },
  }),
}));

import { GET } from '@/app/mcp/authorize/route';

const IP = '203.0.113.9';

const client = {
  id: 'client-1',
  client_name: 'Client 1',
  redirect_uris: ['https://client.example/callback'],
  scopes: ['tools/read'],
  expires_at: null,
  client_secret_hash: null,
  created_at: '2026-08-01T00:00:00.000Z',
};

function makeReq(query: Record<string, string>): NextRequest {
  const url = new URL('http://localhost/mcp/authorize');
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }
  return {
    url: url.toString(),
    nextUrl: url,
    headers: new Headers({ 'cf-ray': '8f3c-test', 'cf-connecting-ip': IP }),
  } as unknown as NextRequest;
}

async function readBody(res: NextResponse): Promise<{ error: string }> {
  return (await res.json()) as { error: string };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkRateLimitApi.mockResolvedValue(null);
  mocks.getClient.mockResolvedValue(client);
});

describe('GET /mcp/authorize — rate limiting', () => {
  it('returns 429 without a client lookup or a getUser when the limit is exceeded', async () => {
    mocks.checkRateLimitApi.mockResolvedValue({
      status: 429,
      body: { success: false, error: 'limited' },
    });

    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'https://client.example/callback',
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
      })
    );

    expect(res.status).toBe(429);
    expect(mocks.getClient).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('limits the caller IP on its own bucket, fail-closed, before the client lookup', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });

    await GET(makeReq({ response_type: 'code', client_id: 'client-1' }));

    expect(mocks.checkRateLimitApi).toHaveBeenCalledWith({
      key: `mcp-authorize:${IP}`,
      limit: 30,
      windowMs: 10 * 60 * 1000,
      message: expect.any(String),
      failClosed: true,
    });
    expect(mocks.checkRateLimitApi.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getClient.mock.invocationCallOrder[0] as number
    );
  });
});

describe('GET /mcp/authorize', () => {
  it('does not redirect to an unregistered redirect_uri on an invalid response_type', async () => {
    const res = await GET(
      makeReq({
        response_type: 'bogus',
        client_id: 'client-1',
        redirect_uri: 'https://evil.example',
      })
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
    expect(await readBody(res)).toEqual({
      error: 'unsupported_response_type',
      error_description: 'response_type must be "code"',
    });
  });

  it('never redirects when the client is unknown', async () => {
    mocks.getClient.mockResolvedValue(null);
    const res = await GET(
      makeReq({ response_type: 'bogus', redirect_uri: 'https://evil.example' })
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('location')).toBeNull();
  });

  it('redirects an error back to a registered redirect_uri', async () => {
    const res = await GET(
      makeReq({
        response_type: 'bogus',
        client_id: 'client-1',
        redirect_uri: 'https://client.example/callback',
        state: 'state-123',
      })
    );
    expect(res.status).toBe(302);
    const location = res.headers.get('location') ?? '';
    expect(location).toContain('error=unsupported_response_type');
    expect(location).toContain('state=state-123');
  });

  it('rejects an unregistered redirect_uri for a valid authorization request', async () => {
    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'https://evil.example',
      })
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
    expect(await readBody(res)).toEqual({
      error: 'invalid_request',
      error_description: 'redirect_uri is not registered for this client',
    });
  });

  // ADR 0179, measured on 2026-11-13: a CLI re-uses the registration it already
  // holds and binds a fresh loopback port per run. The port is not part of the
  // registration (RFC 8252 §7.3), so the second run used to be refused.
  it('accepts the loopback port a native client bound this run', async () => {
    mocks.getClient.mockResolvedValue({
      ...client,
      redirect_uris: ['http://127.0.0.1:52151/callback'],
    });
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u1', email: 'user@example.com' } },
    });

    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'http://127.0.0.1:63881/callback',
        scope: 'profile.read',
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
      })
    );

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/mcp/connect');
  });

  it('still refuses a loopback redirect on another path', async () => {
    mocks.getClient.mockResolvedValue({
      ...client,
      redirect_uris: ['http://127.0.0.1:52151/callback'],
    });

    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'http://127.0.0.1:63881/stolen',
      })
    );

    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
    expect(await readBody(res)).toEqual({
      error: 'invalid_request',
      error_description: 'redirect_uri is not registered for this client',
    });
  });

  it('does not redirect an expired client to an unregistered redirect_uri', async () => {
    mocks.getClient.mockResolvedValue({ ...client, expires_at: '2020-01-01T00:00:00.000Z' });
    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'https://evil.example',
      })
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('location')).toBeNull();
  });

  it('redirects an unauthenticated user to login preserving the full authorize URL', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'https://client.example/callback',
        scope: 'tools/read',
        state: 'state-123',
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
      })
    );
    expect(res.status).toBe(307);
    const location = res.headers.get('location') ?? '';
    expect(location).toContain('/auth/login');
    // The base is the configured origin, not the request's (ADR-0178): the
    // request here is http://localhost, and a redirect to that is unreachable.
    expect(new URL(location).origin).toBe(env.origin);
    const redirectParam = decodeURIComponent(new URL(location).searchParams.get('redirect') ?? '');
    expect(redirectParam).toMatch(/^\/mcp\/authorize\?/);
    const authorizeQuery = new URL('http://localhost' + redirectParam).searchParams;
    expect(authorizeQuery.get('client_id')).toBe('client-1');
    expect(authorizeQuery.get('redirect_uri')).toBe('https://client.example/callback');
    expect(authorizeQuery.get('code_challenge_method')).toBe('S256');
  });

  it('refuses a missing code_challenge_method even when code_challenge is present', async () => {
    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'https://client.example/callback',
        state: 'state-123',
        code_challenge: 'challenge',
      })
    );
    expect(res.status).toBe(302);
    const location = res.headers.get('location') ?? '';
    expect(location).toContain('error=invalid_request');
    expect(location).toContain('code_challenge');
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('forwards an authenticated user to the consent page with the query preserved', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u1', email: 'user@example.com' } },
    });
    const res = await GET(
      makeReq({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: 'https://client.example/callback',
        scope: 'tools/read',
        state: 'state-123',
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
      })
    );
    expect(res.status).toBe(307);
    const location = res.headers.get('location') ?? '';
    expect(new URL(location).pathname).toBe('/mcp/connect');
    expect(new URL(location).origin).toBe(env.origin);
    const consentQuery = new URL(location).searchParams;
    expect(consentQuery.get('client_id')).toBe('client-1');
    expect(consentQuery.get('state')).toBe('state-123');
  });
});
