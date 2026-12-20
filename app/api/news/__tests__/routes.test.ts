import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const IP = '1.2.3.4';
const RATE_LIMIT_MESSAGE = 'تم تجاوز حدّ الطلب: البحث في الأخبار محدود بـ 60 طلبًا في الدقيقة.';

const mockLoadNewsSearch = vi.fn();
const mockCheckRateLimit = vi.fn();
const mockGetClientIp = vi.fn((_request: NextRequest) => IP);
const mockResolveOptional = vi.fn();
const mockResolveNewsCardCap = vi.fn(async (_userId: string | null): Promise<number> => 5);
const mockPolicy = vi.fn((ip: string) => ({
  key: `news-search:${ip}`,
  limit: 60,
  windowMs: 60_000,
  message: RATE_LIMIT_MESSAGE,
  failClosed: true,
}));

vi.mock('next/server', () => ({
  NextResponse: {
    json: (data: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      data,
      status: init?.status ?? 200,
      headers: init?.headers ?? {},
    }),
  },
}));

vi.mock('@/backend/loaders/news', () => ({
  loadNewsSearch: (query: string, cap: number) => mockLoadNewsSearch(query, cap),
}));

vi.mock('@/backend/config/identity', () => ({
  identity: { resolveOptional: () => mockResolveOptional() },
}));

vi.mock('@/backend/services/news/card-limit', () => ({
  resolveNewsCardCap: (userId: string | null) => mockResolveNewsCardCap(userId),
}));

vi.mock('@/backend/config/rate-limiter', () => ({
  newsSearchRateLimitPolicy: (ip: string) => mockPolicy(ip),
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

vi.mock('@/backend/transport/http', () => ({
  getClientIp: (request: NextRequest) => mockGetClientIp(request),
}));

vi.mock('@/backend/transport/http-result', () => ({
  jsonResult: (status: number, body: unknown, options?: { headers?: Record<string, string> }) => ({
    status,
    body,
    headers: options?.headers ?? {},
  }),
  toNextResponse: (result: {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
  }) => ({
    status: result.status ?? 200,
    data: result.body,
    headers: result.headers ?? {},
  }),
}));

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

import { GET as searchGET } from '@/app/api/news/search/route';
import type { NewsSearchSuggestion } from '@/shared/contracts/news';

interface RouteResponse {
  status: number;
  data: unknown;
  headers: Record<string, string>;
}

function request(params: Record<string, string> = {}): NextRequest {
  return {
    nextUrl: { searchParams: new URLSearchParams(params) },
    headers: new Headers(),
  } as unknown as NextRequest;
}

function body(res: RouteResponse): Record<string, unknown> {
  return res.data as Record<string, unknown>;
}

const SUGGESTION: NewsSearchSuggestion = {
  id: 'story-1',
  headline: 'اتفاق جديد في الشرق',
  category: 'politics',
  sourceName: 'مصدر تجريبي',
  digestDate: '2026-10-24',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckRateLimit.mockResolvedValue(true);
  mockLoadNewsSearch.mockResolvedValue({ hits: [SUGGESTION] });
  mockResolveOptional.mockResolvedValue({ user: null, client: null });
  mockResolveNewsCardCap.mockResolvedValue(5);
});

describe('GET /api/news/search', () => {
  it('rejects an overlong query with 400 before any database read', async () => {
    const res = (await searchGET(request({ q: 'أ'.repeat(81) }))) as unknown as RouteResponse;

    expect(res.status).toBe(400);
    expect(body(res).error).toContain('طويلة جداً');
    expect(mockLoadNewsSearch).not.toHaveBeenCalled();
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
  });

  it('accepts a query of exactly the maximum length', async () => {
    const query = 'أ'.repeat(80);

    await searchGET(request({ q: query }));

    expect(mockLoadNewsSearch).toHaveBeenCalledWith(query, 5);
  });

  it('trims and sanitises the query before it reaches the loader', async () => {
    await searchGET(request({ q: '  %اتفاق,  الآن  ' }));

    expect(mockLoadNewsSearch).toHaveBeenCalledWith('اتفاق الآن', 5);
  });

  it('answers an empty result for a missing, blank or punctuation-only query without any I/O', async () => {
    for (const q of [undefined, '', '   ', '???']) {
      const res = (await searchGET(
        request(q === undefined ? {} : { q })
      )) as unknown as RouteResponse;

      expect(res.status).toBe(200);
      expect(res.data).toEqual({ hits: [] });
    }

    expect(mockLoadNewsSearch).not.toHaveBeenCalled();
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(4);
    expect(mockResolveNewsCardCap).not.toHaveBeenCalled();
  });

  it('asks the visitor allowance for an anonymous caller', async () => {
    mockResolveNewsCardCap.mockResolvedValue(1);

    await searchGET(request({ q: 'اتفاق' }));

    expect(mockResolveNewsCardCap).toHaveBeenCalledWith(null);
    expect(mockLoadNewsSearch).toHaveBeenCalledWith('اتفاق', 1);
  });

  it("caps a signed-in reader's hits with their plan's allowance", async () => {
    mockResolveOptional.mockResolvedValue({
      user: { id: 'user-1' },
      client: {},
    });
    mockResolveNewsCardCap.mockResolvedValue(50);

    await searchGET(request({ q: 'اتفاق' }));

    expect(mockResolveNewsCardCap).toHaveBeenCalledWith('user-1');
    expect(mockLoadNewsSearch).toHaveBeenCalledWith('اتفاق', 50);
  });

  it('reads a failing session as anonymous rather than failing the search', async () => {
    mockResolveOptional.mockRejectedValue(new Error('no session'));

    const res = (await searchGET(request({ q: 'اتفاق' }))) as unknown as RouteResponse;

    expect(res.status).toBe(200);
    expect(mockResolveNewsCardCap).toHaveBeenCalledWith(null);
  });

  it('answers only the fields the combobox paints, never a story body or its link', async () => {
    const res = (await searchGET(request({ q: 'اتفاق' }))) as unknown as RouteResponse;
    const hits = body(res).hits as Array<Record<string, unknown>>;

    expect(hits[0]).toEqual(SUGGESTION);
    expect(Object.keys(hits[0] ?? {}).sort()).toEqual([
      'category',
      'digestDate',
      'headline',
      'id',
      'sourceName',
    ]);
  });

  it('keeps the answer no-store', async () => {
    const res = (await searchGET(request({ q: 'اتفاق' }))) as unknown as RouteResponse;

    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('returns 429 with an Arabic message when the per-IP limit is exhausted', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = (await searchGET(request({ q: 'اتفاق' }))) as unknown as RouteResponse;

    expect(res.status).toBe(429);
    expect(body(res).error).toBe(RATE_LIMIT_MESSAGE);
    expect(mockLoadNewsSearch).not.toHaveBeenCalled();
  });

  it('refuses at the ceiling before the query is validated', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = (await searchGET(request({ q: 'أ'.repeat(81) }))) as unknown as RouteResponse;

    expect(res.status).toBe(429);
    expect(body(res).error).toBe(RATE_LIMIT_MESSAGE);
    expect(mockLoadNewsSearch).not.toHaveBeenCalled();
  });

  it('throttles per client IP and fails closed on a limiter outage', async () => {
    await searchGET(request({ q: 'اتفاق' }));

    expect(mockGetClientIp).toHaveBeenCalled();
    expect(mockPolicy).toHaveBeenCalledWith(IP);
    expect(mockCheckRateLimit).toHaveBeenCalledWith(`news-search:${IP}`, 60, 60_000, {
      failClosed: true,
    });
  });
});
