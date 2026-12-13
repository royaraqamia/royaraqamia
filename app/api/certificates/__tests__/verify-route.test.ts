import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const lookup = vi.fn();
const checkRateLimit = vi.fn();
const captureMessage = vi.fn();

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: (...args: unknown[]) => captureMessage(...args),
}));

vi.mock('@/backend/config/certificates', () => ({
  createAdminCertificatesService: () => ({}),
  lookupVerifiedCertificate: (...args: unknown[]) => lookup(...args),
}));

vi.mock('@/backend/config/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/rate-limiter')>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => checkRateLimit(...args),
  };
});

import { POST } from '@/app/api/certificates/verify/route';

const IP = '203.0.113.9';
const VALID_CODE = 'COMP-2026-A1B2C3D4';

function request(body: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('https://site.example/api/certificates/verify', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cf-ray': 'x',
      'cf-connecting-ip': IP,
      ...headers,
    },
    body,
  });
}

async function send(body: string, headers?: Record<string, string>) {
  return POST(request(body, headers), { params: Promise.resolve({}) });
}

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue(true);
  lookup.mockResolvedValue({ success: false, error: 'لم يتم العثور' });
});

describe('POST /api/certificates/verify', () => {
  it('answers 413 before the ceiling, the lookup or any report', async () => {
    const response = await send(JSON.stringify({ code: VALID_CODE }), {
      'content-length': '999999',
    });

    expect(response.status).toBe(413);
    expect(lookup).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('refuses at the IP ceiling before the body is read, and reports the scope', async () => {
    checkRateLimit.mockImplementation(async (key: string) => !key.startsWith(`verify:${IP}`));
    const req = request(JSON.stringify({ code: VALID_CODE }));

    const response = await POST(req, { params: Promise.resolve({}) });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: false, rateLimited: true });
    expect(lookup).not.toHaveBeenCalled();
    expect(req.bodyUsed).toBe(false);
    expect(captureMessage).toHaveBeenCalledWith(
      'api/certificates/verify: rate-limited',
      expect.objectContaining({
        tags: { 'route.outcome': 'rate-limited', 'route.outcome.scope': 'ip' },
      })
    );
  });

  it('answers a malformed code with the format sentence and never keys a store on it', async () => {
    const response = await send(JSON.stringify({ code: 'not-a-code' }));

    expect(await response.json()).toMatchObject({
      success: false,
      error: expect.stringContaining('صيغة الرمز غير صالحة'),
    });
    expect(lookup).not.toHaveBeenCalled();
    const keys = checkRateLimit.mock.calls.map(([key]) => key);
    expect(keys).toEqual([`verify:${IP}`]);
    expect(captureMessage).toHaveBeenCalledWith(
      'api/certificates/verify: invalid-format',
      expect.anything()
    );
  });

  it('treats a body without a code as a malformed code', async () => {
    const response = await send(JSON.stringify({}));

    expect(await response.json()).toMatchObject({ success: false });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('refuses at the code ceiling after the format check, and reports the scope', async () => {
    checkRateLimit.mockImplementation(async (key: string) => !key.includes(VALID_CODE));

    const response = await send(JSON.stringify({ code: VALID_CODE }));

    expect(await response.json()).toMatchObject({ success: false, rateLimited: true });
    expect(lookup).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      'api/certificates/verify: rate-limited',
      expect.objectContaining({
        tags: { 'route.outcome': 'rate-limited', 'route.outcome.scope': 'code' },
      })
    );
  });

  it('verifies above the ceiling with the sanitized code and the same order', async () => {
    lookup.mockResolvedValue({ success: true, certificate: { certificate_code: VALID_CODE } });

    const response = await send(JSON.stringify({ code: `  ${VALID_CODE.toLowerCase()}  ` }));

    expect(await response.json()).toMatchObject({ success: true });
    expect(lookup).toHaveBeenCalledWith(VALID_CODE, expect.any(Function));
    const keys = checkRateLimit.mock.calls.map(([key]) => key);
    expect(keys).toEqual([`verify:${IP}`, `verify:${VALID_CODE}`]);
  });
});
