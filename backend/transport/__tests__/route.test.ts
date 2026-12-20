import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.fn();
const admin = vi.fn();
const bearerUser = vi.fn();
const checkRateLimit = vi.fn();
const getRateLimitDecision = vi.fn();
const captureMessage = vi.fn();
const readMultipart = vi.fn();

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: (...args: unknown[]) => captureMessage(...args),
}));

vi.mock('@/backend/middleware/bearer-auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => bearerUser(...args),
}));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: () => session(),
    admin: () => admin(),
  });
});

vi.mock('@/backend/transport/multipart', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/transport/multipart')>();
  return {
    ...actual,
    readMultipartWithin: (...args: unknown[]) => readMultipart(...args),
  };
});

vi.mock('@/backend/config/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/rate-limiter')>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => checkRateLimit(...args),
    getRateLimitDecision: (...args: unknown[]) => getRateLimitDecision(...args),
  };
});

import { MultipartTooLargeError } from '@/backend/transport/multipart';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute, defineStreamRoute, type RouteIdentity } from '@/backend/transport/route';

const SESSION = { user: { id: 'member-1', email: 'm@example.com' }, client: { scoped: true } };
const ADMIN = {
  kind: 'admin' as const,
  identity: { user: { id: 'admin-1', email: 'a@example.com' }, client: {} },
};

const ipPolicy = (ip: string) => ({
  key: `test:${ip}`,
  limit: 1,
  windowMs: 60_000,
  message: 'تم تجاوز الحد.',
  failClosed: true,
});

function request(path = '/api/test', init: ConstructorParameters<typeof NextRequest>[1] = {}) {
  return new NextRequest(`https://site.example${path}`, {
    method: 'GET',
    headers: { 'cf-ray': 'x', 'cf-connecting-ip': '203.0.113.9' },
    ...init,
  });
}

function multipart(bytes = 16): NextRequest {
  const boundary = '----royaraqamia-test';
  const body =
    `--${boundary}\r\n` +
    'Content-Disposition: form-data; name="file"; filename="a.png"\r\n' +
    'Content-Type: image/png\r\n\r\n' +
    'x'.repeat(bytes) +
    `\r\n--${boundary}--\r\n`;
  return request('/api/upload', {
    method: 'POST',
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'cf-ray': 'x',
      'cf-connecting-ip': '203.0.113.9',
    },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  session.mockResolvedValue(SESSION);
  admin.mockResolvedValue(ADMIN);
  bearerUser.mockResolvedValue(null);
  checkRateLimit.mockResolvedValue(true);
  getRateLimitDecision.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  readMultipart.mockResolvedValue(new FormData());
});

describe('defineRoute credential doors', () => {
  it('runs a public handler with no identity and the trusted edge address', async () => {
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const GET = defineRoute(
      { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
      { handler }
    );

    const response = await GET(request(), { params: Promise.resolve({}) });

    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ identity: null, ip: '203.0.113.9' })
    );
  });

  it('hands a member route the resolved session identity', async () => {
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const GET = defineRoute(
      { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
      { handler }
    );

    await GET(request(), { params: Promise.resolve({}) });

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        identity: { userId: 'member-1', userEmail: 'm@example.com', supabase: { scoped: true } },
      })
    );
  });

  it('refuses a signed-out member before the handler and before the body is read', async () => {
    session.mockResolvedValue({ user: null, client: null });
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'member', limiter: 'ip', body: 'json', telemetry: 'none' },
      { handler, limiters: { ip: ipPolicy } }
    );
    const req = request('/api/test', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-ray': 'x',
        'cf-connecting-ip': '203.0.113.9',
      },
      body: JSON.stringify({ sent: true }),
    });

    const response = await POST(req, { params: Promise.resolve({}) });

    expect(response.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect(req.bodyUsed).toBe(false);
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it('answers 403 for a non-admin and never reaches the handler', async () => {
    admin.mockResolvedValue({ kind: 'forbidden' });
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const GET = defineRoute(
      { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
      { handler }
    );

    const response = await GET(request(), { params: Promise.resolve({}) });

    expect(response.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it('runs the token verifier before the handler', async () => {
    const handler = vi.fn(async () => jsonResult(200, { allowlisted: true }));
    const authenticate = vi.fn(async (): Promise<RouteIdentity | null> => null);
    const GET = defineRoute(
      { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
      { handler, authenticate }
    );

    const refused = await GET(request(), { params: Promise.resolve({}) });
    expect(refused.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();

    authenticate.mockResolvedValue({ userId: 'runner-1', userEmail: '' });
    const allowed = await GET(request(), { params: Promise.resolve({}) });
    expect(allowed.status).toBe(200);
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ identity: { userId: 'runner-1', userEmail: '' } })
    );
  });

  it('awaits Next 16 params before the handler', async () => {
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const GET = defineRoute(
      { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
      { handler }
    );

    await GET(request('/api/community/hello'), { params: Promise.resolve({ slug: 'hello' }) });

    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ params: { slug: 'hello' } }));
  });
});

describe('defineRoute body ceilings', () => {
  it('parses a JSON body inside the ceiling', async () => {
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'public', limiter: 'none', body: 'json', telemetry: 'none' },
      { handler }
    );

    await POST(
      request('/api/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: ['a'] }),
      }),
      { params: Promise.resolve({}) }
    );

    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ body: { ids: ['a'] } }));
  });

  it('answers 413 without running the handler or keeping the body', async () => {
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'public', limiter: 'none', body: 'json', telemetry: 'none' },
      { handler }
    );

    const response = await POST(
      request('/api/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': '999999' },
        body: '{}',
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
  });

  it('leaves malformed JSON to the handler as a null body', async () => {
    const handler = vi.fn(async () => jsonResult(400, { success: false }));
    const POST = defineRoute(
      { who: 'public', limiter: 'none', body: 'json', telemetry: 'none' },
      { handler }
    );

    const response = await POST(
      request('/api/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{nope',
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(400);
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ body: null }));
  });

  it('reads a multipart body within its declared file ceiling', async () => {
    const parsed = new FormData();
    parsed.set('note', 'hello');
    readMultipart.mockResolvedValue(parsed);
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'public', limiter: 'none', body: 'multipart', telemetry: 'none' },
      { handler, bodyMaxBytes: 1024 }
    );

    await POST(multipart(), { params: Promise.resolve({}) });

    expect(readMultipart).toHaveBeenCalledWith(expect.anything(), 1024);
    const [context] = handler.mock.calls[0] as unknown as [{ body: FormData }];
    expect(context.body).toBe(parsed);
  });

  it('answers 413 for multipart over the file ceiling', async () => {
    readMultipart.mockRejectedValue(new MultipartTooLargeError(64));
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'public', limiter: 'none', body: 'multipart', telemetry: 'none' },
      { handler, bodyMaxBytes: 64 }
    );

    const response = await POST(multipart(4096), { params: Promise.resolve({}) });

    expect(response.status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('defineRoute ceilings', () => {
  it('refuses at the IP ceiling before the body is read or the handler runs', async () => {
    checkRateLimit.mockResolvedValue(false);
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
      { handler, limiters: { ip: ipPolicy } }
    );
    const req = request('/api/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [] }),
    });

    const response = await POST(req, { params: Promise.resolve({}) });

    expect(response.status).toBe(429);
    expect(handler).not.toHaveBeenCalled();
    expect(req.bodyUsed).toBe(false);
  });

  it('runs the IP ceiling, then the body, then the code ceiling', async () => {
    const order: string[] = [];
    checkRateLimit.mockImplementation(async () => true);
    const handler = vi.fn(async () => {
      order.push('handler');
      return jsonResult(200, { ok: true });
    });
    const POST = defineRoute<{
      who: 'public';
      limiter: 'ip+code';
      body: 'json';
      telemetry: 'none';
    }>(
      { who: 'public', limiter: 'ip+code', body: 'json', telemetry: 'none' },
      {
        handler,
        limiters: {
          ip: (ip) => {
            order.push('ip');
            return ipPolicy(ip);
          },
          code: ({ body, ip }) => {
            order.push('code');
            const code = (body as { code?: string } | null)?.code ?? '';
            return { ...ipPolicy(ip), key: `code:${code}` };
          },
        },
      }
    );

    await POST(
      request('/api/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'COMP-2026-ABCDEFGH' }),
      }),
      { params: Promise.resolve({}) }
    );

    expect(order).toEqual(['ip', 'code', 'handler']);
  });

  it('lets the code stage answer before the handler (a malformed code)', async () => {
    const handler = vi.fn(async () => jsonResult(200, { verified: false }));
    const POST = defineRoute<{
      who: 'public';
      limiter: 'ip+code';
      body: 'json';
      telemetry: 'none';
    }>(
      { who: 'public', limiter: 'ip+code', body: 'json', telemetry: 'none' },
      {
        handler,
        limiters: {
          ip: ipPolicy,
          code: () => jsonResult(400, { success: false }),
        },
      }
    );

    const response = await POST(
      request('/api/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'nope' }),
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });

  it('adds Retry-After from the limiter decision for a policy that asks for it', async () => {
    getRateLimitDecision.mockResolvedValue({ allowed: false, retryAfterMs: 90_000 });
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
      {
        handler,
        limiters: { ip: (ip) => ({ ...ipPolicy(ip), retryAfter: true }) },
      }
    );

    const response = await POST(request('/api/test', { method: 'POST' }), {
      params: Promise.resolve({}),
    });

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('90');
    expect(getRateLimitDecision).toHaveBeenCalledWith('test:203.0.113.9', 1, 60_000, {
      failClosed: true,
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('uses the route refusal when a ceiling is spent', async () => {
    checkRateLimit.mockResolvedValue(false);
    const handler = vi.fn(async () => jsonResult(200, { ok: true }));
    const POST = defineRoute(
      { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
      {
        handler,
        limiters: { ip: ipPolicy },
        whenLimited: (message) => jsonResult(200, { success: false, error: message }),
      }
    );

    const response = await POST(
      request('/api/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: false });
    expect(handler).not.toHaveBeenCalled();
  });

  it('fails at definition when a fact has no installed policy', () => {
    expect(() =>
      defineRoute(
        { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
        { handler: async () => jsonResult(200, {}) }
      )
    ).toThrow(/needs limiters.ip/);

    expect(() =>
      defineRoute(
        { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
        { handler: async () => jsonResult(200, {}) }
      )
    ).toThrow(/needs authenticate/);
  });
});

describe('defineRoute telemetry', () => {
  it('reports a closed outcome through the seam, with no extra bag', async () => {
    const handler = vi.fn(
      async ({ report }: { report: (outcome: { kind: string; scope?: string }) => void }) => {
        report({ kind: 'rate-limited', scope: 'ip' });
        return jsonResult(200, { ok: true });
      }
    );
    const GET = defineRoute(
      { who: 'public', limiter: 'none', body: 'none', telemetry: 'outcome' },
      { handler }
    );

    await GET(request('/api/certificates/verify'), { params: Promise.resolve({}) });

    expect(captureMessage).toHaveBeenCalledWith(
      'api/certificates/verify: rate-limited',
      expect.objectContaining({
        tags: { 'route.outcome': 'rate-limited', 'route.outcome.scope': 'ip' },
      })
    );
    const [, options] = captureMessage.mock.calls[0] as [string, Record<string, unknown>];
    expect(options).not.toHaveProperty('extra');
  });
});

describe('defineStreamRoute', () => {
  it('runs the member identity and returns the stream unchanged', async () => {
    const handler = vi.fn(async () => new Response('event: ping\n\n'));
    const GET = defineStreamRoute(
      { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
      { handler }
    );

    const response = await GET(request('/api/chat/stream'), { params: Promise.resolve({}) });

    expect(await response.text()).toBe('event: ping\n\n');
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ identity: expect.objectContaining({ userId: 'member-1' }) })
    );
  });

  it('refuses a signed-out stream before the handler', async () => {
    session.mockResolvedValue({ user: null, client: null });
    const handler = vi.fn(async () => new Response('event: ping\n\n'));
    const GET = defineStreamRoute(
      { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
      { handler }
    );

    const response = await GET(request('/api/chat/stream'), { params: Promise.resolve({}) });

    expect(response.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });
});
