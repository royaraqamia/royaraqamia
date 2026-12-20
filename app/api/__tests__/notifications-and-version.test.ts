import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

import type { NextRequest } from 'next/server';

function readBody<T>(res: Response): T {
  return (res as unknown as { data: T }).data;
}

/**
 * A notifications response is account-scoped even when it is anonymous, so it
 * must be `no-store` on every path (#461). The mock keeps whatever headers the
 * handler passed to `NextResponse.json`, so a dropped header reads as `{}`.
 */
function expectNoStore(res: Response): void {
  const headers = (res as unknown as { headers: Record<string, string> }).headers;
  expect(headers['Cache-Control']).toBe('no-store');
}

const mockGetAuthUser = vi.fn();
const mockService = {
  getNotifications: vi.fn(),
  getUnreadCount: vi.fn(),
  markAllAsRead: vi.fn(),
  markAsRead: vi.fn(),
  delete: vi.fn(),
};

vi.mock('next/server', () => ({
  NextResponse: {
    json: vi.fn((data: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      data,
      status: init?.status ?? 200,
      headers: init?.headers ?? {},
    })),
  },
}));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: async () => {
      const { user, supabase } = await mockGetAuthUser();
      return { user, client: supabase };
    },
  });
});

vi.mock('@/backend/config/notifications', () => ({
  createSupabaseNotificationService: () => mockService,
  createAdminNotificationService: vi.fn(),
}));

import { GET as listGET, PATCH as markAllPATCH } from '@/app/api/notifications/route';
import { GET as summaryGET } from '@/app/api/notifications/summary/route';
import { GET as unreadGET } from '@/app/api/notifications/unread-count/route';
import { PATCH as markOnePATCH, DELETE as deleteOne } from '@/app/api/notifications/[id]/route';
import { GET as versionGET } from '@/app/api/version/route';

const user = { id: 'u-1', email: 'user@example.com' };
const notification = {
  id: 'n-1',
  user_id: 'u-1',
  type: 'certificate_issued',
  title: 'شهادة',
  body: null,
  metadata: {},
  is_read: false,
  created_at: '2026-08-02T08:00:00.000Z',
  read_at: null,
};

const params = Promise.resolve({ id: 'n-1' });

function request(): NextRequest {
  return {
    nextUrl: { searchParams: new URLSearchParams() },
    headers: new Headers(),
  } as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/notifications', () => {
  it('returns an empty list for unauthenticated users', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, client: null });
    const res = await listGET(request());
    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({ notifications: [] });
    expectNoStore(res);
  });

  it('returns the user notifications', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.getNotifications.mockResolvedValue([notification]);

    const res = await listGET(request());

    expect(res.status).toBe(200);
    expect(readBody<{ notifications: unknown[] }>(res).notifications).toEqual([notification]);
    expect(mockService.getNotifications).toHaveBeenCalledWith('u-1');
    expectNoStore(res);
  });

  it('returns 500, not an empty list, when the service throws', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.getNotifications.mockRejectedValue(new Error('db down'));

    const res = await listGET(request());

    expect(res.status).toBe(500);
    expect(readBody(res)).toEqual({ error: 'فشل تحميل الإشعارات' });
    expectNoStore(res);
  });
});

describe('GET /api/notifications/summary', () => {
  it('answers a guest with an empty list and zero in one auth resolution', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, client: null });
    const res = await summaryGET(request());
    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({ notifications: [], count: 0 });
    expect(mockGetAuthUser).toHaveBeenCalledTimes(1);
    expectNoStore(res);
  });

  it('answers the feed and the badge from one auth resolution', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.getNotifications.mockResolvedValue([notification]);
    mockService.getUnreadCount.mockResolvedValue(3);

    const res = await summaryGET(request());

    expect(readBody(res)).toEqual({ notifications: [notification], count: 3 });
    expect(mockGetAuthUser).toHaveBeenCalledTimes(1);
    expect(mockService.getNotifications).toHaveBeenCalledWith('u-1');
    expect(mockService.getUnreadCount).toHaveBeenCalledWith('u-1');
    expectNoStore(res);
  });

  it('returns 500, not an empty summary, when either read throws', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.getNotifications.mockRejectedValue(new Error('db down'));
    const res = await summaryGET(request());
    expect(res.status).toBe(500);
    expect(readBody(res)).toEqual({ error: 'فشل تحميل الإشعارات' });
    expectNoStore(res);
  });
});

describe('PATCH /api/notifications (mark all read)', () => {
  it('is a no-op success for unauthenticated users', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, client: null });
    const res = await markAllPATCH(request());
    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({ success: true });
    expectNoStore(res);
  });

  it('marks all notifications as read', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.markAllAsRead.mockResolvedValue(undefined);

    const res = await markAllPATCH(request());

    expect(readBody(res)).toEqual({ success: true });
    expect(mockService.markAllAsRead).toHaveBeenCalledWith('u-1');
    expectNoStore(res);
  });

  it('returns 500 when the service throws', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.markAllAsRead.mockRejectedValue(new Error('db down'));

    const res = await markAllPATCH(request());

    expect(res.status).toBe(500);
    expect(readBody(res)).toEqual({ error: 'فشل تحديث الإشعارات' });
    expectNoStore(res);
  });
});

describe('GET /api/notifications/unread-count', () => {
  it('returns 0 for unauthenticated users', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, client: null });
    const res = await unreadGET(request());
    expect(readBody(res)).toEqual({ count: 0 });
    expectNoStore(res);
  });

  it('returns the unread count', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.getUnreadCount.mockResolvedValue(4);

    const res = await unreadGET(request());

    expect(readBody(res)).toEqual({ count: 4 });
    expectNoStore(res);
  });

  it('returns 500, not a zero count, when the service throws', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.getUnreadCount.mockRejectedValue(new Error('db down'));

    const res = await unreadGET(request());

    expect(res.status).toBe(500);
    expect(readBody(res)).toEqual({ error: 'فشل تحميل عدد الإشعارات' });
    expectNoStore(res);
  });
});

describe('PATCH /api/notifications/[id]', () => {
  it('is a no-op success for unauthenticated users', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, client: null });
    const res = await markOnePATCH(request(), { params });
    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({ success: true });
    expect(mockService.markAsRead).not.toHaveBeenCalled();
    expectNoStore(res);
  });

  it('marks a single notification as read', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.markAsRead.mockResolvedValue(undefined);

    const res = await markOnePATCH(request(), { params });

    expect(readBody(res)).toEqual({ success: true });
    expect(mockService.markAsRead).toHaveBeenCalledWith('n-1', 'u-1');
    expectNoStore(res);
  });

  it('returns 500 when the service throws', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.markAsRead.mockRejectedValue(new Error('db down'));

    const res = await markOnePATCH(request(), { params });

    expect(res.status).toBe(500);
    expect(readBody(res)).toEqual({ error: 'فشل تحديث الإشعار' });
    expectNoStore(res);
  });
});

describe('DELETE /api/notifications/[id]', () => {
  it('is a no-op success for unauthenticated users', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, client: null });
    const res = await deleteOne(request(), { params });
    expect(res.status).toBe(200);
    expect(readBody(res)).toEqual({ success: true });
    expect(mockService.delete).not.toHaveBeenCalled();
    expectNoStore(res);
  });

  it('deletes a notification', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.delete.mockResolvedValue(undefined);

    const res = await deleteOne(request(), { params });

    expect(readBody(res)).toEqual({ success: true });
    expect(mockService.delete).toHaveBeenCalledWith('n-1', 'u-1');
    expectNoStore(res);
  });

  it('returns 500 when the service throws', async () => {
    mockGetAuthUser.mockResolvedValue({ user, client: {} });
    mockService.delete.mockRejectedValue(new Error('db down'));

    const res = await deleteOne(request(), { params });

    expect(res.status).toBe(500);
    expect(readBody(res)).toEqual({ error: 'فشل حذف الإشعار' });
    expectNoStore(res);
  });
});

describe('GET /api/version', () => {
  function expectVersionShape(body: Record<string, unknown>) {
    expect(typeof body.releaseVersion).toBe('string');
    expect(body.releaseVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(typeof body.commit).toBe('string');
    expect(typeof body.ref).toBe('string');
    expect(typeof body.env).toBe('string');
    expect(typeof body.releasedAt).toBe('string');
    expect(Number.isNaN(Date.parse(String(body.releasedAt)))).toBe(false);
  }

  it('returns the deployment id when present', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_123');
    const res = await versionGET(request());
    const body = readBody<Record<string, string>>(res);
    expect(body).toMatchObject({ version: 'dpl_123' });
    expectVersionShape(body);
  });

  it('falls back to the git commit sha', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', '');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'abc123def');
    const res = await versionGET(request());
    const body = readBody<Record<string, string>>(res);
    expect(body).toMatchObject({ version: 'abc123def' });
    expectVersionShape(body);
  });

  it('falls back to the build id', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', '');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
    vi.stubEnv('NEXT_BUILD_ID', 'build-1');
    const res = await versionGET(request());
    const body = readBody<Record<string, string>>(res);
    expect(body).toMatchObject({ version: 'build-1' });
    expectVersionShape(body);
  });

  it('falls back to the Render commit on a Render deploy', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', '');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
    vi.stubEnv('NEXT_BUILD_ID', '');
    vi.stubEnv('RENDER_GIT_COMMIT', 'ff4ae27abc');
    const res = await versionGET(request());
    const body = readBody<Record<string, string>>(res);
    expect(body).toMatchObject({ version: 'ff4ae27abc' });
    expectVersionShape(body);
  });

  it('returns "unknown" when nothing is set', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', '');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
    vi.stubEnv('NEXT_BUILD_ID', '');
    vi.stubEnv('RENDER_GIT_COMMIT', '');
    const res = await versionGET(request());
    const body = readBody<Record<string, string>>(res);
    expect(body).toMatchObject({ version: 'unknown' });
    expectVersionShape(body);
  });

  it('sets an edge-cacheable cache control header', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_123');
    const res = await versionGET(request());
    expect(res.status).toBe(200);
    const cacheControl = (res.headers as unknown as Record<string, string>)['Cache-Control'];
    expect(cacheControl).toContain('s-maxage=60');
  });
});
