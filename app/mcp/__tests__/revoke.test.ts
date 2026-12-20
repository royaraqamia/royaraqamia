import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const { mockGetClient, mockRevokeToken, mockCheckRateLimit } = vi.hoisted(() => ({
  mockGetClient: vi.fn(),
  mockRevokeToken: vi.fn(),
  mockCheckRateLimit: vi.fn(),
}));

vi.mock('@/backend/config/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/rate-limiter')>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});

vi.mock('@/backend/config/mcp', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/mcp')>();
  return {
    ...actual,
    createDefaultMcpOAuthProvider: () => ({
      getClient: mockGetClient,
      revokeToken: mockRevokeToken,
    }),
  };
});

import { POST } from '@/app/mcp/revoke/route';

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

function makeReq(fields: Record<string, string> = {}): NextRequest {
  const form = new FormData();
  for (const [key, value] of Object.entries({ client_id: 'client-1', ...fields })) {
    form.set(key, value);
  }
  return {
    url: 'http://localhost/mcp/revoke',
    headers: new Headers({ 'cf-ray': '8f3c-test', 'cf-connecting-ip': IP }),
    bodyUsed: true,
    formData: async () => form,
  } as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckRateLimit.mockResolvedValue(true);
  mockGetClient.mockResolvedValue(client);
  mockRevokeToken.mockResolvedValue(undefined);
});

describe('POST /mcp/revoke — rate limiting', () => {
  it('returns 429 without a client or token lookup when the limit is exceeded', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = await POST(makeReq({ token: 'tok' }));

    expect(res.status).toBe(429);
    expect(mockGetClient).not.toHaveBeenCalled();
    expect(mockRevokeToken).not.toHaveBeenCalled();
  });

  it('limits the caller IP on its own bucket, fail-closed, before the client lookup', async () => {
    await POST(makeReq({ token: 'tok' }));

    expect(mockCheckRateLimit).toHaveBeenCalledWith(`mcp-revoke:${IP}`, 30, 10 * 60 * 1000, {
      failClosed: true,
    });
    expect(mockCheckRateLimit.mock.invocationCallOrder[0]).toBeLessThan(
      mockGetClient.mock.invocationCallOrder[0] as number
    );
  });
});

describe('POST /mcp/revoke — RFC 7009 behaviour', () => {
  it('answers 200 for a token nobody recognises', async () => {
    const res = await POST(makeReq({ token: 'unknown-token' }));

    expect(res.status).toBe(200);
    expect(mockRevokeToken).toHaveBeenCalledWith({
      token: 'unknown-token',
      client,
      clientSecret: undefined,
    });
  });

  it('rejects a request with no token before the client lookup', async () => {
    const res = await POST(makeReq());

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_request' });
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  it('rejects an unknown client_id', async () => {
    mockGetClient.mockResolvedValue(null);

    const res = await POST(makeReq({ token: 'tok', client_id: 'nope' }));

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'invalid_client' });
    expect(mockRevokeToken).not.toHaveBeenCalled();
  });
});
