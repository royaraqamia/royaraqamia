import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const IP = '1.2.3.4';
const RATE_LIMIT_MESSAGE = 'تم تجاوز حدّ الطلب: البحث في المجتمع محدود بـ 60 طلبًا في الدقيقة.';

const mockLoadCommunitySearch = vi.fn();
const mockLoadCommunityIndex = vi.fn();
const mockGetCommunityPost = vi.fn();
const mockGetCommunityMember = vi.fn();
const mockListMemberFollowStates = vi.fn();
const mockListMemberPresence = vi.fn();
const mockCheckRateLimit = vi.fn();
const mockGetClientIp = vi.fn((_request: NextRequest) => IP);
const mockPolicy = vi.fn((ip: string) => ({
  key: `community-search:${ip}`,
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

vi.mock('@/backend/loaders/community', () => ({
  loadCommunitySearch: (query: string) => mockLoadCommunitySearch(query),
  loadCommunityIndex: (...args: unknown[]) => mockLoadCommunityIndex(...args),
}));

vi.mock('@/backend/controllers/community', () => ({
  getCommunityPost: (...args: unknown[]) => mockGetCommunityPost(...args),
  getCommunityMember: (...args: unknown[]) => mockGetCommunityMember(...args),
  listMemberFollowStates: (...args: unknown[]) => mockListMemberFollowStates(...args),
  listMemberPresence: (...args: unknown[]) => mockListMemberPresence(...args),
}));

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({ session: async () => ({ user: null, client: null }) });
});

vi.mock('@/backend/config/rate-limiter', () => ({
  communitySearchRateLimitPolicy: (ip: string) => mockPolicy(ip),
  communityEngagementRateLimitPolicy: (ip: string) => mockPolicy(ip),
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

vi.mock('@/backend/transport/http', () => ({
  getClientIp: (request: NextRequest) => mockGetClientIp(request),
}));

vi.mock('@/backend/transport/http-result', () => ({
  jsonResult: (status: number, body: unknown, options?: { headers?: Record<string, string> }) => ({
    status,
    body,
    headers: options?.headers,
  }),
  toNextResponse: (result: { status?: number; body?: unknown }) => ({
    status: result.status ?? 200,
    data: result.body,
  }),
}));

import { GET as searchGET } from '@/app/api/community/search/route';
import { GET as indexGET } from '@/app/api/community/index/route';
import { GET as postGET } from '@/app/api/community/[slug]/route';
import { GET as profileGET } from '@/app/api/u/[username]/route';
import { POST as memberStatesPOST } from '@/app/api/community/members/states/route';
import { POST as memberPresencePOST } from '@/app/api/community/presence/route';

type RouteResponse = { status: number; data: unknown };

/** A POST the seam can read: a real body, since the descriptor owns the read. */
function jsonRequest(payload: unknown): NextRequest {
  return new Request('https://site.example/api/community/members/states', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }) as unknown as NextRequest;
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

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckRateLimit.mockResolvedValue(true);
  mockLoadCommunitySearch.mockResolvedValue({ people: [], posts: [] });
  mockLoadCommunityIndex.mockResolvedValue({ posts: [], nextCursor: null });
  mockGetCommunityPost.mockResolvedValue({ status: 200, body: { post: {}, postTags: [] } });
  mockGetCommunityMember.mockResolvedValue({ status: 200, body: { member: {}, posts: [] } });
  mockListMemberFollowStates.mockResolvedValue({
    status: 200,
    body: { success: true, states: {} },
  });
  mockListMemberPresence.mockResolvedValue({
    status: 200,
    body: { success: true, online: {} },
  });
});

describe('GET /api/community/search', () => {
  it('rejects an overlong query with 400 before any database read', async () => {
    const res = (await searchGET(request({ q: 'أ'.repeat(81) }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(400);
    expect(body(res).error).toContain('طويلة جداً');
    expect(mockLoadCommunitySearch).not.toHaveBeenCalled();
  });

  it('refuses at the ceiling before the query is even parsed', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = (await searchGET(request({ q: 'أ'.repeat(81) }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(429);
    expect(mockLoadCommunitySearch).not.toHaveBeenCalled();
  });

  it('accepts a query of exactly the maximum length', async () => {
    const query = 'أ'.repeat(80);

    await searchGET(request({ q: query }), { params: Promise.resolve({}) });

    expect(mockLoadCommunitySearch).toHaveBeenCalledWith(query);
  });

  it('trims the query before it reaches the loader', async () => {
    await searchGET(request({ q: '  ahmad  ' }), { params: Promise.resolve({}) });

    expect(mockLoadCommunitySearch).toHaveBeenCalledWith('ahmad');
  });

  it('answers an empty result for a missing or blank query without any I/O', async () => {
    for (const q of [undefined, '', '   ']) {
      const res = (await searchGET(request(q === undefined ? {} : { q }), {
        params: Promise.resolve({}),
      })) as unknown as RouteResponse;

      expect(res.status).toBe(200);
      expect(res.data).toEqual({ people: [], posts: [] });
    }

    expect(mockLoadCommunitySearch).not.toHaveBeenCalled();
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(3);
  });

  it('returns 429 with an Arabic message when the per-IP limit is exhausted', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = (await searchGET(request({ q: 'ahmad' }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(429);
    expect(body(res).error).toBe(RATE_LIMIT_MESSAGE);
    expect(mockLoadCommunitySearch).not.toHaveBeenCalled();
  });

  it('throttles per client IP and fails closed on a limiter outage', async () => {
    await searchGET(request({ q: 'ahmad' }), { params: Promise.resolve({}) });

    expect(mockGetClientIp).toHaveBeenCalled();
    expect(mockPolicy).toHaveBeenCalledWith(IP);
    expect(mockCheckRateLimit).toHaveBeenCalledWith(`community-search:${IP}`, 60, 60_000, {
      failClosed: true,
    });
  });
});

describe('GET /api/community/index', () => {
  it('rejects an overlong query with 400 before any database read', async () => {
    const res = (await indexGET(request({ q: 'أ'.repeat(81) }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(400);
    expect(body(res).error).toContain('طويلة جداً');
    expect(mockLoadCommunityIndex).not.toHaveBeenCalled();
  });

  it('rejects an overlong cursor with 400 before any database read', async () => {
    const res = (await indexGET(request({ cursor: 'a'.repeat(201) }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(400);
    expect(body(res).error).toContain('مرجع التصفّح');
    expect(mockLoadCommunityIndex).not.toHaveBeenCalled();
  });

  it('passes the bounded and trimmed query and cursor to the loader', async () => {
    await indexGET(request({ q: '  ahmad  ', cursor: ' c1 ' }), { params: Promise.resolve({}) });

    expect(mockLoadCommunityIndex).toHaveBeenCalledWith('c1', 'ahmad', 9);
  });

  it('passes null and an empty query for the unfiltered first page', async () => {
    await indexGET(request(), { params: Promise.resolve({}) });

    expect(mockLoadCommunityIndex).toHaveBeenCalledWith(null, '', 9);
  });

  it('normalises a blank cursor to the first page', async () => {
    await indexGET(request({ cursor: '   ' }), { params: Promise.resolve({}) });

    expect(mockLoadCommunityIndex).toHaveBeenCalledWith(null, '', 9);
  });

  it('returns 429 with an Arabic message when the per-IP limit is exhausted', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = (await indexGET(request({ q: 'ahmad' }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(429);
    expect(body(res).error).toBe(RATE_LIMIT_MESSAGE);
    expect(mockLoadCommunityIndex).not.toHaveBeenCalled();
  });
});

describe('GET /api/community/[slug]', () => {
  it('passes the route slug to the controller', async () => {
    const res = (await postGET(request(), {
      params: Promise.resolve({ slug: 'my-post' }),
    })) as unknown as RouteResponse;

    expect(mockGetCommunityPost).toHaveBeenCalledWith('my-post');
    expect(res.status).toBe(200);
  });

  it('answers the controller’s refusal unchanged', async () => {
    mockGetCommunityPost.mockResolvedValue({
      status: 404,
      body: { error: 'المنشور غير موجود.' },
    });

    const res = (await postGET(request(), {
      params: Promise.resolve({ slug: 'missing-post' }),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(404);
  });
});

describe('GET /api/u/[username]', () => {
  it('passes the route handle to the controller', async () => {
    const res = (await profileGET(request(), {
      params: Promise.resolve({ username: 'ahmad' }),
    })) as unknown as RouteResponse;

    expect(mockGetCommunityMember).toHaveBeenCalledWith('ahmad');
    expect(res.status).toBe(200);
  });

  it('answers the controller’s refusal unchanged', async () => {
    mockGetCommunityMember.mockResolvedValue({
      status: 404,
      body: { error: 'الملف غير موجود.' },
    });

    const res = (await profileGET(request(), {
      params: Promise.resolve({ username: 'missing' }),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(404);
  });
});

describe('POST /api/community/members/states', () => {
  it('passes the roster ids to the controller as a body', async () => {
    const ids = ['u1', 'u2'];

    const res = (await memberStatesPOST(jsonRequest({ memberIds: ids }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(200);
    expect(mockListMemberFollowStates).toHaveBeenCalledWith(ids);
  });

  it('hands a malformed body to the controller to refuse', async () => {
    await memberStatesPOST(jsonRequest(null), { params: Promise.resolve({}) });

    expect(mockListMemberFollowStates).toHaveBeenCalledWith(undefined);
  });
});

describe('POST /api/community/presence', () => {
  it('passes the visible roster ids to the controller as a body', async () => {
    const ids = ['u1', 'u2'];

    const res = (await memberPresencePOST(jsonRequest({ memberIds: ids }), {
      params: Promise.resolve({}),
    })) as unknown as RouteResponse;

    expect(res.status).toBe(200);
    expect(mockListMemberPresence).toHaveBeenCalledWith(ids);
  });

  it('hands a malformed body to the controller to refuse', async () => {
    await memberPresencePOST(jsonRequest(null), { params: Promise.resolve({}) });

    expect(mockListMemberPresence).toHaveBeenCalledWith(undefined);
  });
});
