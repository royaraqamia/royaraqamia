import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { ShortLinkRedirectError } from '@/backend/services/linksnap/redirect-url';
import { AppError } from '@/backend/shared/errors';

function readBody<T>(res: Response): T {
  return (res as unknown as { data: T }).data;
}

const mockGetAuthenticatedUser = vi.fn();
const mockGetSessionUser = vi.fn();
const mockCheckRateLimit = vi.fn();
const mockGetClientIp = vi.fn();
const mockGetErrorMessage = vi.fn((err: unknown) =>
  err instanceof Error ? err.message : 'حدث خطأ غير متوقع.'
);

const mockShorten = { execute: vi.fn() };
const mockAvailability = { execute: vi.fn() };
const mockListLinks = { execute: vi.fn() };
const mockUpdateLink = { execute: vi.fn() };
const mockDeleteLink = { execute: vi.fn() };
const mockAnalytics = { execute: vi.fn() };
const mockModerate = { execute: vi.fn() };
const mockStats = { execute: vi.fn() };
const mockRedirect = { execute: vi.fn() };
const mockBulkAction = { execute: vi.fn() };
const mockUnlock = { execute: vi.fn() };

vi.mock('next/server', () => ({
  NextResponse: class MockNextResponse {
    body: unknown;
    status: number;
    url?: string;
    type?: string;
    // The counted-action route mints the visitor id it counts against
    // (ADR-0176), so the double has to model a response that can set one.
    cookies = { set: vi.fn() };
    constructor(body: unknown, init?: { status?: number }) {
      this.body = body;
      this.status = init?.status ?? 200;
    }
    static json(data: unknown, init?: { status?: number }) {
      return { ...new MockNextResponse(data, init), data };
    }
    static redirect(url: string, status?: number) {
      return { url, status: status ?? 307, type: 'redirect' };
    }
  },
  NextRequest: class {},
}));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: async () => ({ user: await mockGetSessionUser(), client: {} }),
    optional: async () => ({ user: await mockGetSessionUser(), client: {} }),
    bearer: (authorization: string | null) => mockGetAuthenticatedUser(authorization),
  });
});

vi.mock('@/backend/config/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/rate-limiter')>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});

vi.mock('@/backend/transport/http', () => ({
  getClientIp: (req: unknown) => mockGetClientIp(req),
}));

vi.mock('@/backend/shared/errors', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/shared/errors')>();
  return { ...actual, getErrorMessage: (err: unknown) => mockGetErrorMessage(err) };
});

vi.mock('@/backend/config/linksnap', () => ({
  createShortenUrlService: () => mockShorten,
  createCheckCodeAvailabilityService: () => mockAvailability,
  createListLinksService: () => mockListLinks,
  createUpdateLinkService: () => mockUpdateLink,
  createDeleteLinkService: () => mockDeleteLink,
  createGetUrlAnalyticsService: () => mockAnalytics,
  createModerateLinkService: () => mockModerate,
  createGetSystemStatsService: () => mockStats,
  createRedirectUrlService: () => mockRedirect,
  createBulkLinkActionService: () => mockBulkAction,
  createUnlockLinkService: () => mockUnlock,
}));

vi.mock('@/backend/config/plans', () => ({
  createPlanGate: () => ({
    cap: async () => {},
    meter: async (_subject: unknown, _action: string, run: () => Promise<unknown>) => run(),
    reserve: async () => 'event-1',
    release: async () => {},
  }),
}));

import { POST as shortenPOST } from '@/app/linksnap/api/shorten/route';
import { GET as availabilityGET } from '@/app/linksnap/api/availability/route';
import {
  GET as linksGET,
  PATCH as linksPATCH,
  DELETE as linksDELETE,
} from '@/app/linksnap/api/links/route';
import { GET as analyticsGET } from '@/app/linksnap/api/analytics/[code]/route';
import { POST as bulkActionPOST } from '@/app/linksnap/api/links/bulk/route';
import { POST as moderatePOST } from '@/app/linksnap/api/admin/moderate/route';
import { GET as statsGET } from '@/app/linksnap/api/admin/stats/route';
import { GET as redirectGET } from '@/app/[code]/route';
import { POST as unlockPOST } from '@/app/linksnap/api/unlock/route';

function makeReq(body?: unknown, headers: Record<string, string> = {}) {
  let stream: ReadableStream<Uint8Array> | undefined;
  if (body !== undefined) {
    const text = JSON.stringify(body);
    stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
  }
  return {
    body: stream,
    headers: new Headers(headers),
    url: 'http://localhost/linksnap/api/links?code=abc123',
  } as unknown as NextRequest;
}

const now = new Date('2026-08-02T08:00:00.000Z');
const shortLink = {
  code: 'abc123',
  originalUrl: 'https://example.com',
  userId: 'u-1',
  createdAt: now,
  updatedAt: now,
  isBlocked: false,
  expiresAt: null,
  passwordHash: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetClientIp.mockReturnValue('127.0.0.1');
  mockCheckRateLimit.mockResolvedValue(true);
  mockGetSessionUser.mockResolvedValue(null);
});

describe('POST /linksnap/api/shorten', () => {
  it('shortens a URL for an authenticated user (higher limit)', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockShorten.execute.mockResolvedValue(shortLink);

    const res = await shortenPOST(makeReq({ originalUrl: 'https://example.com' }));

    expect(res.status).toBe(200);
    expect(readBody<{ success: boolean; link: Record<string, unknown> }>(res).success).toBe(true);
    expect(
      readBody<{
        success: boolean;
        link: { code: string; originalUrl: string; createdAt: string; userId: string };
      }>(res).link
    ).toEqual({
      code: 'abc123',
      originalUrl: 'https://example.com',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      userId: 'u-1',
      expiresAt: null,
      status: 'active',
      clientId: null,
    });
    expect(mockCheckRateLimit).toHaveBeenCalledWith('shorten:u-1', 50, 600_000, {
      failClosed: true,
    });
  });

  it('shortens a URL for an anonymous user (lower limit)', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    mockShorten.execute.mockResolvedValue({ ...shortLink, userId: null });

    const res = await shortenPOST(makeReq({ originalUrl: 'https://example.com' }));

    expect(res.status).toBe(200);
    expect(mockCheckRateLimit).toHaveBeenCalledWith('shorten:127.0.0.1', 5, 600_000, {
      failClosed: true,
    });
  });

  it('returns 429 when rate limited', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    mockCheckRateLimit.mockResolvedValue(false);

    const res = await shortenPOST(makeReq({ originalUrl: 'https://example.com' }));

    expect(res.status).toBe(429);
    expect(mockShorten.execute).not.toHaveBeenCalled();
  });

  it('returns a 400 with the error message for invalid input', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    mockShorten.execute.mockRejectedValue(new AppError('URL cannot be empty.', 400));

    const res = await shortenPOST(makeReq({ originalUrl: '' }));

    expect(res.status).toBe(400);
    expect(readBody(res)).toEqual({ success: false, error: 'URL cannot be empty.' });
  });
});

describe('GET /linksnap/api/availability', () => {
  it('returns 401 without authentication before counting the ceiling', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    mockGetSessionUser.mockResolvedValue(null);

    const res = await availabilityGET(makeReq());

    expect(res.status).toBe(401);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it('checks availability for the code under the IP ceiling', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockAvailability.execute.mockResolvedValue({ code: 'abc123', available: true });

    const res = await availabilityGET(makeReq());

    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({
      success: true,
      availability: { code: 'abc123', available: true },
    });
    expect(mockCheckRateLimit).toHaveBeenCalledWith('slug-availability:127.0.0.1', 60, 60_000, {
      failClosed: true,
    });
  });
});

describe('GET /linksnap/api/links', () => {
  it('returns 401 without authentication', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    const res = await linksGET(makeReq());
    expect(res.status).toBe(401);
  });

  it('reads with the session cookie when no bearer header is present (#385)', async () => {
    mockGetSessionUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockListLinks.execute.mockResolvedValue([shortLink]);

    const res = await linksGET(makeReq());

    expect(res.status).toBe(200);
    expect(mockListLinks.execute).toHaveBeenCalledWith('u-1');
  });

  it('lists links for an authenticated user', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockListLinks.execute.mockResolvedValue([shortLink]);

    const res = await linksGET(makeReq());

    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({
      success: true,
      links: [
        {
          code: 'abc123',
          originalUrl: 'https://example.com',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          isBlocked: false,
          expiresAt: null,
          passwordProtected: false,
          status: 'active',
          clientId: null,
          deletedAt: null,
        },
      ],
    });
  });

  it('returns 500 on service errors', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockListLinks.execute.mockRejectedValue(new Error('db down'));

    const res = await linksGET(makeReq());

    expect(res.status).toBe(500);
    expect(readBody(res)).toEqual({ success: false, error: 'db down' });
  });
});

describe('PATCH /linksnap/api/links', () => {
  it('returns 400 when code or originalUrl is missing', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockUpdateLink.execute.mockRejectedValue(
      new AppError("كل من 'code' و 'originalUrl' مطلوبان.", 400)
    );

    const res = await linksPATCH(makeReq({ code: 'abc123' }));

    expect(res.status).toBe(400);
    expect(readBody<{ error: string }>(res).error).toContain('originalUrl');
  });

  it('updates a link', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockUpdateLink.execute.mockResolvedValue({ ...shortLink, originalUrl: 'https://new.com' });

    const res = await linksPATCH(makeReq({ code: 'abc123', originalUrl: 'https://new.com' }));

    expect(res.status).toBe(200);
    expect(readBody<{ link: { originalUrl: string } }>(res).link.originalUrl).toBe(
      'https://new.com'
    );
    expect(mockUpdateLink.execute).toHaveBeenCalledWith('abc123', 'u-1', {
      originalUrl: 'https://new.com',
    });
  });

  it('returns 401 without authentication', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    const res = await linksPATCH(makeReq({ code: 'abc123', originalUrl: 'https://new.com' }));
    expect(res.status).toBe(401);
  });
});

describe('DELETE /linksnap/api/links', () => {
  it('returns 400 when the code query param is missing', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockDeleteLink.execute.mockRejectedValue(new AppError('رمز الرَّابط مطلوب.', 400));
    const res = await linksDELETE({
      url: 'http://localhost/linksnap/api/links',
      headers: new Headers(),
    } as unknown as NextRequest);
    expect(res.status).toBe(400);
    expect(readBody<{ error: string }>(res).error).toBe('رمز الرَّابط مطلوب.');
  });

  it('returns 401 without authentication', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    const req = { url: 'http://localhost/linksnap/api/links?code=abc123', headers: new Headers() };
    const res = await linksDELETE(req as unknown as NextRequest);
    expect(res.status).toBe(401);
  });

  it('deletes a link the user owns', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockDeleteLink.execute.mockResolvedValue(true);

    const req = { url: 'http://localhost/linksnap/api/links?code=abc123', headers: new Headers() };
    const res = await linksDELETE(req as unknown as NextRequest);

    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({ success: true, message: 'تم حذف الرَّابط بنجاح.' });
    expect(mockDeleteLink.execute).toHaveBeenCalledWith('abc123', 'u-1');
  });
});

describe('GET /linksnap/api/analytics/[code]', () => {
  it('returns 400 when the code is missing', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockAnalytics.execute.mockRejectedValue(new AppError('رمز الرَّابط مطلوب.', 400));
    const res = await analyticsGET(makeReq(), { params: Promise.resolve({ code: '' }) });
    expect(res.status).toBe(400);
  });

  it('returns 401 without authentication', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    const res = await analyticsGET(makeReq(), { params: Promise.resolve({ code: 'abc123' }) });
    expect(res.status).toBe(401);
  });

  it('returns the analytics summary', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockAnalytics.execute.mockResolvedValue({
      totalClicks: 3,
      recentClicks: [],
      clicksByDate: [],
      topReferrers: [],
    });

    const res = await analyticsGET(makeReq(), { params: Promise.resolve({ code: 'abc123' }) });

    expect(res.status).toBe(200);
    expect(readBody<{ analytics: { totalClicks: number } }>(res).analytics.totalClicks).toBe(3);
    expect(mockAnalytics.execute).toHaveBeenCalledWith('abc123', 'u-1', undefined);
  });
});

describe('POST /linksnap/api/links/bulk', () => {
  it('returns 401 without authentication', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    mockBulkAction.execute.mockResolvedValue({ action: 'delete', affected: 0 });
    const res = await bulkActionPOST(makeReq({ action: 'delete', codes: ['a', 'b'] }));
    expect(res.status).toBe(401);
  });

  it('returns 400 when the action is invalid', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockBulkAction.execute.mockRejectedValue(
      new AppError("القيمة 'action' يجب أن تكون صالحة.", 400)
    );
    const res = await bulkActionPOST(makeReq({ action: 'copy', codes: ['a'] }));
    expect(res.status).toBe(400);
  });

  it('returns 400 when no codes are provided', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockBulkAction.execute.mockRejectedValue(new AppError('يجب اختيار رابط واحد على الأقل.', 400));
    const res = await bulkActionPOST(makeReq({ action: 'delete', codes: [] }));
    expect(res.status).toBe(400);
  });

  it('deletes the selected links', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'a@b.com' });
    mockBulkAction.execute.mockResolvedValue({ action: 'delete', affected: 2 });

    const res = await bulkActionPOST(makeReq({ action: 'delete', codes: ['a', 'b'] }));

    expect(res.status).toBe(200);
    expect(readBody<{ affected: number }>(res)).toEqual({ success: true, affected: 2 });
    expect(mockBulkAction.execute).toHaveBeenCalled();
  });
});

describe('POST /linksnap/api/admin/moderate', () => {
  it('returns 400 when isBlocked is not a boolean', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'admin@example.com' });
    mockModerate.execute.mockRejectedValue(
      new AppError("كل من 'code' والقيمة المنطقية 'isBlocked' مطلوبان.", 400)
    );
    const res = await moderatePOST(makeReq({ code: 'abc123', isBlocked: 'yes' }));
    expect(res.status).toBe(400);
  });

  it('blocks a link as an admin', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'admin@example.com' });
    mockModerate.execute.mockResolvedValue({ ...shortLink, isBlocked: true });

    const res = await moderatePOST(makeReq({ code: 'abc123', isBlocked: true }));

    expect(res.status).toBe(200);
    expect(readBody<{ message: string }>(res).message).toBe('تم حظر الرَّابط بنجاح.');
    expect(readBody<{ link: { isBlocked: boolean } }>(res).link.isBlocked).toBe(true);
    expect(mockModerate.execute).toHaveBeenCalledWith('admin@example.com', 'abc123', true);
  });

  it('unblocks a link as an admin', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'admin@example.com' });
    mockModerate.execute.mockResolvedValue({ ...shortLink, isBlocked: false });

    const res = await moderatePOST(makeReq({ code: 'abc123', isBlocked: false }));

    expect(res.status).toBe(200);
    expect(readBody<{ message: string }>(res).message).toBe('تم إلغاء حظر الرَّابط بنجاح.');
  });
});

describe('GET /linksnap/api/admin/stats', () => {
  it('returns 401 without authentication', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null);
    const res = await statsGET(makeReq());
    expect(res.status).toBe(401);
  });

  it('returns the system stats for an admin', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'admin@example.com' });
    mockStats.execute.mockResolvedValue({
      totalLinks: 5,
      totalClicks: 50,
      blockedLinksCount: 0,
      links: [],
    });

    const res = await statsGET(makeReq());

    expect(res.status).toBe(200);
    expect(readBody<{ stats: { totalLinks: number } }>(res).stats.totalLinks).toBe(5);
    expect(mockStats.execute).toHaveBeenCalledWith('admin@example.com');
  });

  it('returns 500 when the admin check fails', async () => {
    mockGetAuthenticatedUser.mockResolvedValue({ id: 'u-1', email: 'user@example.com' });
    mockStats.execute.mockRejectedValue(
      new Error('Access Denied: Administrative privileges required.')
    );

    const res = await statsGET(makeReq());

    expect(res.status).toBe(500);
    expect(readBody<{ error: string }>(res).error).toBe(
      'Access Denied: Administrative privileges required.'
    );
  });
});

describe('GET /[code] redirect route', () => {
  const headers = {
    referer: 'https://ref.com',
    'user-agent': 'Mozilla',
    'x-vercel-ip-country': 'SY',
  };

  it('redirects to the original URL with 302', async () => {
    mockRedirect.execute.mockResolvedValue('https://example.com');
    const res = await redirectGET(makeReq(undefined, headers), {
      params: Promise.resolve({ code: 'abc123' }),
    });

    expect(res.status).toBe(302);
    expect(res.url).toBe('https://example.com');
    expect(mockRedirect.execute).toHaveBeenCalledWith('abc123', {
      referrer: 'https://ref.com',
      userAgent: 'Mozilla',
      ipCountry: 'SY',
    });
  });

  it('redirects to the blocked page when the link is deactivated', async () => {
    process.env.APP_URL = 'http://localhost:3000';
    mockRedirect.execute.mockRejectedValue(
      new ShortLinkRedirectError(
        'This link has been deactivated due to terms of service violations.',
        'blocked'
      )
    );
    const res = await redirectGET(makeReq(undefined, {}), {
      params: Promise.resolve({ code: 'abc123' }),
    });

    expect(res.status).toBe(302);
    expect(res.url).toBe('http://localhost:3000/?tab=/linksnap&error=blocked&code=abc123');
  });

  it('redirects to the not-found page for unknown codes', async () => {
    process.env.APP_URL = 'http://localhost:3000';
    mockRedirect.execute.mockRejectedValue(
      new ShortLinkRedirectError('Short link not found.', 'not-found')
    );
    const res = await redirectGET(makeReq(undefined, {}), {
      params: Promise.resolve({ code: 'abc123' }),
    });

    expect(res.status).toBe(302);
    expect(res.url).toBe('http://localhost:3000/?tab=/linksnap&error=not-found&code=abc123');
  });

  it('returns 404 for reserved codes', async () => {
    const reserved = ['_private', 'api', 'favicon.ico', 'page.json'];
    for (const code of reserved) {
      mockRedirect.execute.mockRejectedValue(
        new ShortLinkRedirectError('Short link not found.', 'reserved')
      );
      const res = await redirectGET(makeReq(undefined, {}), {
        params: Promise.resolve({ code }),
      });
      expect(res.status).toBe(404);
      expect(mockRedirect.execute).toHaveBeenCalledWith(code, expect.any(Object));
    }
  });

  it('redirects to the unlock page when the link is password protected', async () => {
    process.env.APP_URL = 'http://localhost:3000';
    mockRedirect.execute.mockRejectedValue(
      new ShortLinkRedirectError('This short link is password protected.', 'password-protected')
    );
    const res = await redirectGET(makeReq(undefined, {}), {
      params: Promise.resolve({ code: 'abc123' }),
    });

    expect(res.status).toBe(302);
    expect(res.url).toBe('http://localhost:3000/unlock/abc123');
  });
});

describe('POST /linksnap/api/unlock', () => {
  it('returns the original URL on a correct password', async () => {
    mockUnlock.execute.mockResolvedValue('https://example.com');

    const res = await unlockPOST(makeReq({ code: 'abc123', password: 's3cret' }));

    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({ success: true, originalUrl: 'https://example.com' });
    expect(mockCheckRateLimit).toHaveBeenCalledWith('link-unlock:127.0.0.1', 15, 600_000, {
      failClosed: true,
    });
  });

  it('returns 429 when rate limited', async () => {
    mockCheckRateLimit.mockResolvedValue(false);

    const res = await unlockPOST(makeReq({ code: 'abc123', password: 'x' }));

    expect(res.status).toBe(429);
    expect(mockUnlock.execute).not.toHaveBeenCalled();
  });

  it('returns 400 when code or password are missing', async () => {
    const res = await unlockPOST(makeReq({ code: 'abc123' }));

    expect(res.status).toBe(400);
    expect(mockUnlock.execute).not.toHaveBeenCalled();
  });

  it('returns 401 when the password is wrong', async () => {
    mockUnlock.execute.mockRejectedValue(new AppError('كلمة المرور غير صحيحة.', 401));

    const res = await unlockPOST(makeReq({ code: 'abc123', password: 'wrong' }));

    expect(res.status).toBe(401);
    expect(readBody(res)).toEqual({ success: false, error: 'كلمة المرور غير صحيحة.' });
  });

  it('returns 403 for a blocked link and exposes no original URL', async () => {
    const message = 'الرمز المختصر /abc123 تم إلغاء تنشيطه بسبب انتهاك إرشادات المجتمع.';
    mockUnlock.execute.mockRejectedValue(new AppError(message, 403));

    const res = await unlockPOST(makeReq({ code: 'abc123', password: 's3cret' }));

    expect(res.status).toBe(403);
    expect(readBody(res)).toEqual({ success: false, error: message });
  });

  it('returns 410 for an expired link and exposes no original URL', async () => {
    const message = 'انتهت صلاحية الرمز المختصر /abc123.';
    mockUnlock.execute.mockRejectedValue(new AppError(message, 410));

    const res = await unlockPOST(makeReq({ code: 'abc123', password: 's3cret' }));

    expect(res.status).toBe(410);
    expect(readBody(res)).toEqual({ success: false, error: message });
  });

  it('returns 404 when the link is missing or deleted', async () => {
    mockUnlock.execute.mockRejectedValue(
      new ShortLinkRedirectError('Short link not found.', 'not-found')
    );

    const res = await unlockPOST(makeReq({ code: 'abc123', password: 's3cret' }));

    expect(res.status).toBe(404);
    expect(readBody(res)).toEqual({
      success: false,
      error: 'الرمز المختصر /abc123 غير موجود.',
    });
  });
});
