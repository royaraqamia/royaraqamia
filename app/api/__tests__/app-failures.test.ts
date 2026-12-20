import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

import type { NextRequest } from 'next/server';

vi.mock('next/server', () => ({
  NextResponse: {
    json: vi.fn((data: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      data,
      status: init?.status ?? 200,
      headers: init?.headers ?? {},
    })),
  },
}));

const mockCheckRateLimit = vi.fn();
const mockRecord = vi.fn();

vi.mock('@/backend/config/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/rate-limiter')>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});
vi.mock('@/backend/shared/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/backend/config/observability', () => ({
  createAppFailureService: () => ({ record: (report: unknown) => mockRecord(report) }),
}));

import { POST } from '@/app/api/app-failures/route';

const IP = '203.0.113.7';

function request(payload: unknown): NextRequest {
  return new Request('https://site.example/api/app-failures', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cf-ray': '8f3c-test',
      'cf-connecting-ip': IP,
    },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  }) as unknown as NextRequest;
}

function body(res: Response): unknown {
  return (res as unknown as { data: unknown }).data;
}

const CRASH = {
  version: 1,
  kind: 'crash',
  reason: 'uncaught',
  signature: 'java.lang.IllegalStateException',
  shell: { name: '1.0.21', code: 20021 },
  contracts: '05eb4c086b1b',
  frames: ['com.royaraqamia.app.Shell.onCreate(Shell.kt:9)'],
  at: 1_700_000_000_000,
};

describe('POST /api/app-failures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckRateLimit.mockResolvedValue(true);
  });

  it('accepts a report the app actually sends', async () => {
    const res = await POST(request(CRASH));

    expect(res.status).toBe(200);
    expect(body(res)).toEqual({ success: true });
    expect(mockRecord).toHaveBeenCalledWith(CRASH);
    expect(mockCheckRateLimit).toHaveBeenCalledWith(`app-failure:${IP}`, 30, 60_000, {
      failClosed: true,
    });
  });

  it('answers 400 for a body the contract refuses, after the ceiling', async () => {
    const res = await POST(request({ ...CRASH, contracts: 'HEAD' }));

    expect(res.status).toBe(400);
    expect(body(res)).toEqual({ success: false, error: 'تقرير عطل غير صالح.' });
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('answers 400 when the body is not JSON at all', async () => {
    const res = await POST(request('{not json'));

    expect(res.status).toBe(400);
  });

  it('answers 429 when the limiter refuses, and files nothing', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = await POST(request(CRASH));

    expect(res.status).toBe(429);
    expect(mockRecord).not.toHaveBeenCalled();
  });
});
