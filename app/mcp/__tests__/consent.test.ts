import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { NextRequest, NextResponse } from 'next/server';
import type { McpOAuthRepository } from '@/backend/repositories/mcp/mcp-oauth-repository';

const mocks = vi.hoisted(() => ({
  getClient: vi.fn(),
  saveAuthCode: vi.fn(),
  getUser: vi.fn(),
  mint: vi.fn(),
  listConnected: vi.fn(),
  cap: vi.fn(),
}));

vi.mock('@/backend/config/env', () => ({
  env: {
    origin: 'https://royaraqamia.com',
    mcpTokenEncryptionKey: '00'.repeat(32),
    adminEmails: [],
  },
}));

vi.mock('@/backend/config/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/rate-limiter')>();
  return { ...actual, checkRateLimit: vi.fn(async () => true) };
});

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
    createDefaultMcpConnectedAppService: () => ({ list: mocks.listConnected }),
  };
});

vi.mock('@/backend/services/mcp/bridge-session', () => ({
  createMcpBridgeSessionMinter: () => ({ mint: mocks.mint }),
  createMcpBridgeSessionRevoker: () => ({ revoke: vi.fn() }),
}));

vi.mock('@/backend/config/plans', () => ({
  // The cap is one pool shared by both directions (ADR-0155), so the consent
  // route asks the gate rather than the plan's numbers: `incoming` is 0 for a
  // client that is already connected, 1 for a new one. The gate mock enforces a
  // real Free plan cap of 1 so a route that asks for the wrong `incoming` is
  // refused exactly as it would be in production.
  createPlanGate: () => ({ cap: mocks.cap }),
  createUsageService: () => ({
    caps: async () => ({ plan: 'free', unlimited: false, caps: { mcp_connected_apps: 1 } }),
  }),
}));

vi.mock('@/backend/config/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    // No `getSession` on purpose: the consent route must take identity from
    // getUser() and mint its own bridge session, never read the browser's
    // refresh token. If the route reaches for it again, this mock throws.
    auth: { getUser: () => mocks.getUser() },
  }),
}));

vi.mock('next/headers', () => ({
  cookies: () => ({
    getAll: () => [],
    set: vi.fn(),
  }),
}));

import { readBridgeSession } from '@/backend/shared/mcp-token-crypto';
import { POST } from '@/app/mcp/connect/consent/route';
import { OWNED_ITEMS } from '@/shared/contracts/plans';

// The registration's row id and the public `client_id` are two different
// strings for the same client, exactly as they are in the table: token rows
// carry `id`, while the consent form submits `client_id`. A fixture that made
// them equal would hide a comparison against the wrong one.
const client = {
  id: 'df9691ae-5fd3-45bc-9662-e0a0e37616c4',
  client_id: 'SHLPL40sK8oXhwjxu9uptw',
  client_name: 'Client 1',
  redirect_uris: ['https://client.example/callback'],
  scopes: ['tools/read'],
  expires_at: null,
  client_secret_hash: null,
  created_at: '2026-08-01T00:00:00.000Z',
};

/** The Free plan's connected-app pool (ADR-0155): one slot, both directions. */
const FREE_CONNECTED_APP_CAP = 1;

/** A gate that refuses the connection after the cap, as the real one does. */
function capAt(connectedCount: number) {
  return async (_userId: string, _item: string, incoming = 1): Promise<void> => {
    if (connectedCount + incoming > FREE_CONNECTED_APP_CAP) {
      throw new Error('Reached the plan limit for connected apps');
    }
  };
}

function makeForm(overrides: Record<string, string> = {}): FormData {
  const form = new FormData();
  const base: Record<string, string> = {
    action: 'approve',
    client_id: client.client_id,
    redirect_uri: 'https://client.example/callback',
    scope: 'profile.read',
    state: 'state-123',
    code_challenge: 'challenge',
    code_challenge_method: 'S256',
  };
  for (const [key, value] of Object.entries({ ...base, ...overrides })) {
    form.set(key, value);
  }
  return form;
}

function makeReq(
  form: FormData,
  headers: Headers = new Headers({ 'sec-fetch-site': 'same-origin' })
): NextRequest {
  const url = new URL('http://localhost/mcp/connect/consent');
  return {
    url: url.toString(),
    headers,
    bodyUsed: true,
    formData: async () => form,
  } as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getClient.mockResolvedValue(client);
  mocks.mint.mockResolvedValue({ refreshToken: 'bridge-refresh-token' });
  mocks.saveAuthCode.mockResolvedValue({
    code: 'auth-code-123',
    redirectUri: 'https://client.example/callback',
  });
  mocks.listConnected.mockResolvedValue([]);
  mocks.cap.mockImplementation(capAt(0));
});

describe('POST /mcp/connect/consent', () => {
  it('rejects cross-site submissions with 403 and issues no authorization code', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    const res = (await POST(
      makeReq(
        makeForm(),
        new Headers({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' })
      )
    )) as NextResponse & { headers: Headers; status: number };

    expect(res.status).toBe(403);
    // No redirect to the client's callback with a code.
    expect(res.headers.get('location')).toBeNull();
    expect(mocks.saveAuthCode).not.toHaveBeenCalled();
    expect(mocks.mint).not.toHaveBeenCalled();
  });

  it('rejects requests with no origin or sec-fetch-site signal', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    const res = (await POST(makeReq(makeForm(), new Headers()))) as NextResponse & {
      headers: Headers;
      status: number;
    };

    expect(res.status).toBe(403);
    expect(mocks.saveAuthCode).not.toHaveBeenCalled();
  });

  it('mints a bridge session and issues the authorization code', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    const res = (await POST(
      makeReq(makeForm(), new Headers({ origin: 'https://royaraqamia.com' }))
    )) as NextResponse & { headers: Headers; status: number };

    expect(res.status).toBe(302);
    const location = res.headers.get('location') ?? '';
    expect(location).toMatch(/[?&]code=/);
    expect(location).toContain('state=state-123');
    // The grant is backed by a session minted for this user, not by the
    // browser's own refresh token.
    expect(mocks.mint).toHaveBeenCalledWith('admin@royaraqamia.com');
    expect(mocks.saveAuthCode).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u-1',
        sessionEnc: expect.any(String),
      })
    );
    // ...and marked as one of ours, so a later revoke may sign it out instead of
    // leaving it alive behind a disconnected grant (ADR 0023).
    const { sessionEnc } = mocks.saveAuthCode.mock.calls[0]![0];
    expect(readBridgeSession(sessionEnc)).toEqual({
      refreshToken: 'bridge-refresh-token',
      owned: true,
    });
  });

  it('reuses the slot when an already-connected client re-consents at the cap', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    // A live grant lists the registration's *row id*, the form carries the
    // public `client_id`: the same client, two different strings.
    mocks.listConnected.mockResolvedValue([
      {
        clientId: client.id,
        clientName: client.client_name,
        connectedAt: '2026-08-01T00:00:00.000Z',
        lastUsedAt: null,
      },
    ]);
    mocks.cap.mockImplementation(capAt(FREE_CONNECTED_APP_CAP));

    const res = (await POST(
      makeReq(makeForm(), new Headers({ origin: 'https://royaraqamia.com' }))
    )) as NextResponse & { headers: Headers; status: number };

    // The form's public string is what resolves the registration...
    expect(mocks.getClient).toHaveBeenCalledWith(client.client_id);
    // ...and the grant it is matched against is asked to consume no new slot.
    expect(mocks.cap).toHaveBeenCalledWith('u-1', OWNED_ITEMS.mcpInboundApps, 0);
    expect(res.status).toBe(302);
    expect(res.headers.get('location') ?? '').toMatch(/[?&]code=/);
  });

  it('still refuses a genuinely new client when the cap is reached', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    mocks.listConnected.mockResolvedValue([
      {
        clientId: 'a-different-registrations-row-id',
        clientName: 'Some other client',
        connectedAt: '2026-08-01T00:00:00.000Z',
        lastUsedAt: null,
      },
    ]);
    mocks.cap.mockImplementation(capAt(FREE_CONNECTED_APP_CAP));

    const res = (await POST(
      makeReq(makeForm(), new Headers({ origin: 'https://royaraqamia.com' }))
    )) as NextResponse & { headers: Headers; status: number };

    expect(mocks.cap).toHaveBeenCalledWith('u-1', OWNED_ITEMS.mcpInboundApps, 1);
    expect(res.status).toBe(302);
    expect(res.headers.get('location') ?? '').toContain('error=access_denied');
    expect(mocks.saveAuthCode).not.toHaveBeenCalled();
  });

  it('answers server_error when the bridge session cannot be minted', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    mocks.mint.mockResolvedValue(null);
    const res = (await POST(
      makeReq(makeForm(), new Headers({ origin: 'https://royaraqamia.com' }))
    )) as NextResponse & { headers: Headers; status: number };

    expect(res.status).toBe(302);
    expect(res.headers.get('location') ?? '').toContain('error=server_error');
    expect(mocks.saveAuthCode).not.toHaveBeenCalled();
  });

  it('accepts the loopback port a native client bound this run', async () => {
    mocks.getClient.mockResolvedValue({
      ...client,
      redirect_uris: ['http://127.0.0.1:52151/callback'],
    });
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });

    const res = (await POST(
      makeReq(
        makeForm({ redirect_uri: 'http://127.0.0.1:63881/callback' }),
        new Headers({ origin: 'https://royaraqamia.com' })
      )
    )) as NextResponse & { headers: Headers; status: number };

    expect(res.status).toBe(302);
    expect(res.headers.get('location') ?? '').toMatch(/[?&]code=/);
    // The code is issued for the value the request carried, not the registered
    // one: the exchange repeats it and compares them (RFC 6749 §4.1.3).
    expect(mocks.saveAuthCode).toHaveBeenCalledWith(
      expect.objectContaining({ redirectUri: 'http://127.0.0.1:63881/callback' })
    );
  });

  it('still refuses a loopback redirect on another path', async () => {
    mocks.getClient.mockResolvedValue({
      ...client,
      redirect_uris: ['http://127.0.0.1:52151/callback'],
    });
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });

    const res = (await POST(
      makeReq(
        makeForm({ redirect_uri: 'http://127.0.0.1:63881/stolen' }),
        new Headers({ origin: 'https://royaraqamia.com' })
      )
    )) as NextResponse & { headers: Headers; status: number };

    expect(res.status).toBe(400);
    expect(mocks.saveAuthCode).not.toHaveBeenCalled();
  });

  it('refuses a missing code_challenge_method even when code_challenge is present', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    const form = makeForm();
    form.delete('code_challenge_method');

    const res = (await POST(
      makeReq(form, new Headers({ origin: 'https://royaraqamia.com' }))
    )) as NextResponse & { headers: Headers; status: number };

    expect(res.status).toBe(302);
    const location = res.headers.get('location') ?? '';
    expect(location).toContain('error=invalid_request');
    expect(location).toContain('code_challenge');
    expect(mocks.saveAuthCode).not.toHaveBeenCalled();
    expect(mocks.mint).not.toHaveBeenCalled();
  });

  it('refuses a non-S256 code_challenge_method', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@royaraqamia.com' } },
    });
    const res = (await POST(
      makeReq(
        makeForm({ code_challenge_method: 'plain' }),
        new Headers({ origin: 'https://royaraqamia.com' })
      )
    )) as NextResponse & { headers: Headers; status: number };

    expect(res.status).toBe(302);
    expect(res.headers.get('location') ?? '').toContain('error=invalid_request');
    expect(mocks.saveAuthCode).not.toHaveBeenCalled();
  });

  it('redirects to login when the session is missing, preserving the consent query', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const res = (await POST(makeReq(makeForm()))) as NextResponse & {
      headers: Headers;
      status: number;
    };
    expect(res.status).toBe(307);
    const location = res.headers.get('location') ?? '';
    expect(location).toContain('/auth/login');
    // `https://royaraqamia.com` (the mocked env.origin), never the form's own
    // address (ADR-0178).
    expect(new URL(location).origin).toBe('https://royaraqamia.com');
    expect(location).toContain('redirect=%2Fmcp%2Fconnect');
    const redirectParam = decodeURIComponent(new URL(location).searchParams.get('redirect') ?? '');
    expect(redirectParam).toMatch(/^\/mcp\/connect\?/);
    const consentQuery = new URL('http://localhost' + redirectParam).searchParams;
    expect(consentQuery.get('client_id')).toBe(client.client_id);
    expect(consentQuery.get('redirect_uri')).toBe('https://client.example/callback');
    expect(consentQuery.get('state')).toBe('state-123');
  });
});
