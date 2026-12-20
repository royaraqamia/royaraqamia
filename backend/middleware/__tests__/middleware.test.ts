import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockNextUrl: {
  searchParams: URLSearchParams;
  pathname: string;
  clone: ReturnType<typeof vi.fn>;
} = {
  searchParams: new URLSearchParams(),
  pathname: '/',
  clone: vi.fn(),
};

const mockRequest: Record<string, unknown> = {
  url: 'https://royaraqamia.com/',
  headers: new Headers(),
  cookies: {
    getAll: vi.fn().mockReturnValue([]),
    get: vi.fn().mockReturnValue(undefined),
    set: vi.fn(),
  },
  nextUrl: mockNextUrl,
};

function getCookieMock() {
  return (mockRequest.cookies as { getAll: ReturnType<typeof vi.fn> }).getAll;
}

function mockSessionCookie(names: string[] = ['sb-test-ref-auth-token']) {
  getCookieMock().mockReturnValue(names.map((name) => ({ name, value: 'session' })));
}

function mockChunkedSessionCookie() {
  mockSessionCookie(['sb-test-ref-auth-token.0', 'sb-test-ref-auth-token.1']);
}

function convertRedirectUrl(
  url:
    | string
    | URL
    | { pathname: string; searchParams: URLSearchParams; toString?: () => string; href?: string }
): string {
  if (typeof url === 'string') return url;
  if (url instanceof URL) return url.href;
  if (typeof url.toString === 'function' && url.toString !== Object.prototype.toString) {
    return url.toString();
  }
  let href = 'https://royaraqamia.com';
  if (url.pathname) href += url.pathname;
  const qs = url.searchParams?.toString();
  if (qs) href += '?' + qs;
  return href;
}

const { cookieSetMock } = vi.hoisted(() => ({ cookieSetMock: vi.fn() }));

vi.mock('next/server', () => ({
  NextResponse: {
    next: vi.fn(() => ({
      headers: new Headers(),
      cookies: { set: cookieSetMock },
    })),
    redirect: vi.fn((url: string | URL | { pathname: string; searchParams: URLSearchParams }) => {
      const href = convertRedirectUrl(url);
      return {
        headers: new Headers({ location: href }),
        status: 307,
        url: href,
        cookies: { set: cookieSetMock },
      };
    }),
    json: vi.fn((body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      body,
      headers: new Headers(init?.headers),
      status: init?.status ?? 200,
      cookies: { set: cookieSetMock },
    })),
  },
  NextRequest: vi.fn(),
}));

const mockExchangeCodeForSession = vi.fn();
const mockGetSession = vi.fn();
const mockGetUser = vi.fn();

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      exchangeCodeForSession: mockExchangeCodeForSession,
      getSession: mockGetSession,
      getUser: mockGetUser,
    },
  })),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn(() => ({
      upsert: vi.fn(() => ({ maybeSingle: vi.fn() })),
      insert: vi.fn(() => Promise.resolve({ error: null })),
    })),
  })),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockNextUrl.pathname = '/';
  mockNextUrl.searchParams = new URLSearchParams();
  mockNextUrl.clone.mockReturnValue({
    pathname: '/',
    searchParams: new URLSearchParams(),
  });
  mockRequest.url = 'https://royaraqamia.com/';
  mockRequest.headers = new Headers();
  getCookieMock().mockReturnValue([]);
  mockExchangeCodeForSession.mockReset();
  mockGetSession.mockReset();
  mockGetUser.mockReset();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
});

describe('proxy', () => {
  it("answers the bundle's preflight before the gate and the session", async () => {
    mockRequest.method = 'OPTIONS';
    mockRequest.headers = new Headers({ origin: 'https://localhost' });
    mockNextUrl.pathname = '/api/chats';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);

    expect(result.status).toBe(204);
    expect(result.headers.get('access-control-allow-origin')).toBe('https://localhost');
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('resolves the legacy ?tab= addresses in one hop without the retired query', async () => {
    mockNextUrl.pathname = '/notifications';
    mockNextUrl.searchParams = new URLSearchParams('tab=alerts');
    mockRequest.url = 'https://royaraqamia.com/notifications?tab=alerts';

    const { proxy } = await import('@/proxy');
    const alerts = await proxy(mockRequest as never);
    expect(alerts.status).toBe(307);
    expect(alerts.headers.get('location')).toBe('https://royaraqamia.com/notifications');

    mockNextUrl.searchParams = new URLSearchParams('tab=chats');
    mockRequest.url = 'https://royaraqamia.com/notifications?tab=chats';
    const chats = await proxy(mockRequest as never);
    expect(chats.status).toBe(307);
    expect(chats.headers.get('location')).toBe('https://royaraqamia.com/chats');
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('makes every API answer readable by the bundle, and only the bundle', async () => {
    mockRequest.headers = new Headers({ origin: 'https://localhost' });
    mockNextUrl.pathname = '/api/chats';

    const { proxy } = await import('@/proxy');
    const allowed = await proxy(mockRequest as never);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://localhost');
    expect(allowed.headers.get('vary')).toContain('Origin');

    mockRequest.headers = new Headers({ origin: 'https://royaraqamia.com' });
    const site = await proxy(mockRequest as never);
    expect(site.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('skips remote session calls for anonymous public page requests', async () => {
    const { proxy } = await import('@/proxy');
    await proxy(mockRequest as never);

    expect(mockGetSession).not.toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('answers a below-floor shell with 426 before any session work', async () => {
    mockRequest.headers = new Headers({
      'user-agent': 'Mozilla/5.0 RoyaraqamiaShell/1.0.0+19999',
    });
    mockNextUrl.pathname = '/api/me';
    mockRequest.url = 'https://royaraqamia.com/api/me';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);

    expect(result.status).toBe(426);
    expect(result.body).toMatchObject({ code: 'app_update_required' });
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('writes no cookie of its own, so every document stays cacheable', async () => {
    // ADR-0176: a response that carries Set-Cookie is never stored by a shared
    // cache. The country is a server prop now and the visitor id is minted by the
    // counted action, so the middleware has nothing to stamp.
    mockRequest.headers = new Headers({ 'cf-ipcountry': 'SY' });
    mockNextUrl.pathname = '/consultation/book';

    const { proxy } = await import('@/proxy');
    await proxy(mockRequest as never);

    expect(cookieSetMock).not.toHaveBeenCalled();
  });

  it('does not refresh the session on public pages, even with a session cookie', async () => {
    // The browser-side SessionProvider owns refresh here. A server-side refresh
    // would race it for the rotating refresh-token cookie and can sign the user
    // out with a spurious "session expired" redirect.
    mockSessionCookie();

    const { proxy } = await import('@/proxy');
    await proxy(mockRequest as never);

    expect(mockGetSession).not.toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('does not refresh on public pages with a chunked session cookie', async () => {
    mockChunkedSessionCookie();

    const { proxy } = await import('@/proxy');
    await proxy(mockRequest as never);

    expect(mockGetSession).not.toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('redirects logged-in users away from auth pages to root', async () => {
    mockSessionCookie();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockNextUrl.pathname = '/auth/login';
    mockRequest.url = 'https://royaraqamia.com/auth/login';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBe(307);
    expect(result.url).toBe('https://royaraqamia.com/');
  });

  it('redirects unauthenticated users from protected routes to login', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockNextUrl.pathname = '/admin';
    mockRequest.url = 'https://royaraqamia.com/admin';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBe(307);
    expect(result.url).toContain('/auth/login');
  });

  it('allows authenticated users through to protected routes', async () => {
    mockSessionCookie();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockNextUrl.pathname = '/admin';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBeUndefined();
  });

  it('allows unauthenticated users to access public routes', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockNextUrl.pathname = '/';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBeUndefined();
  });

  it('exchanges auth code for session when code param is present', async () => {
    mockExchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: 'u-oauth',
          email: 'oauth@test.com',
          app_metadata: { provider: 'google' },
          user_metadata: { full_name: 'Test User', avatar_url: 'https://avatar.com/1' },
        },
      },
      error: null,
    });
    mockNextUrl.pathname = '/auth/callback';
    mockNextUrl.searchParams = new URLSearchParams('code=auth-code&next=/spendtrack');
    mockRequest.url = 'https://royaraqamia.com/auth/callback?code=auth-code&next=/spendtrack';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(mockExchangeCodeForSession).toHaveBeenCalled();
    expect(result.status).toBe(307);
    expect(result.url).toBe('https://royaraqamia.com/spendtrack');
  });

  it('keeps users on the update-password page after exchanging a recovery code', async () => {
    mockExchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: 'u-recovery',
          email: 'user@example.com',
          app_metadata: { provider: 'email' },
        },
      },
      error: null,
    });
    mockNextUrl.pathname = '/auth/update-password';
    mockNextUrl.searchParams = new URLSearchParams('code=recovery-code');
    mockRequest.url = 'https://royaraqamia.com/auth/update-password?code=recovery-code';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(mockExchangeCodeForSession).toHaveBeenCalled();
    expect(result.status).toBe(307);
    expect(result.url).toBe('https://royaraqamia.com/auth/update-password');
  });

  it('does not bounce authenticated users away from the update-password page', async () => {
    mockSessionCookie();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockNextUrl.pathname = '/auth/update-password';
    mockRequest.url = 'https://royaraqamia.com/auth/update-password';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBeUndefined();
  });

  it('redirects unauthenticated users from /admin to login', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockNextUrl.pathname = '/admin';
    mockRequest.url = 'https://royaraqamia.com/admin';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBe(307);
    expect(result.url).toContain('/auth/login');
  });

  it('redirects unauthenticated users from a nested editor route with the full path', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockNextUrl.pathname = '/admin/certificates/ABC/edit';
    mockRequest.url = 'https://royaraqamia.com/admin/certificates/ABC/edit';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBe(307);
    expect(result.url).toContain('/auth/login');
    expect(result.url).toContain('redirect=%2Fadmin%2Fcertificates%2FABC%2Fedit');
  });

  it('redirects a logged-in user away from /auth/login to the requested safe redirect', async () => {
    mockSessionCookie();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockNextUrl.pathname = '/auth/login';
    mockNextUrl.searchParams = new URLSearchParams('redirect=/spendtrack');
    mockRequest.url = 'https://royaraqamia.com/auth/login?redirect=%2Fspendtrack';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBe(307);
    expect(result.url).toBe('https://royaraqamia.com/spendtrack');
  });

  it('ignores an unsafe redirect param when bouncing logged-in users off auth pages', async () => {
    mockSessionCookie();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockNextUrl.pathname = '/auth/login';
    mockNextUrl.searchParams = new URLSearchParams('redirect=//evil.com');
    mockRequest.url = 'https://royaraqamia.com/auth/login?redirect=%2F%2Fevil.com';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBe(307);
    expect(result.url).toBe('https://royaraqamia.com/');
  });

  it('rejects the same crafted redirects as the shared safe-redirect helper', async () => {
    const { isSafeRedirect } = await import('@/shared/safe-redirect');
    const crafted = [
      '/spendtrack',
      '//evil.com',
      '%2F%2Fevil.com',
      '%252F%252Fevil.com',
      'https://evil.com',
      'javascript:alert(1)',
      'java%0ascript:alert(1)',
    ];

    for (const redirect of crafted) {
      mockSessionCookie();
      mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
      mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
      mockNextUrl.pathname = '/auth/login';
      mockNextUrl.searchParams = new URLSearchParams({ redirect });
      mockRequest.url = `https://royaraqamia.com/auth/login?redirect=${encodeURIComponent(redirect)}`;

      const { proxy } = await import('@/proxy');
      const result = await proxy(mockRequest as never);

      const expected = isSafeRedirect(redirect) ? redirect : '/';
      expect(result.url, `redirect=${redirect}`).toBe(`https://royaraqamia.com${expected}`);
    }
  });

  it('redirects auth signup page to root when user is logged in', async () => {
    mockSessionCookie();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockNextUrl.pathname = '/auth/signup';
    mockRequest.url = 'https://royaraqamia.com/auth/signup';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBe(307);
    expect(result.url).toBe('https://royaraqamia.com/');
  });

  it('does not redirect unauthenticated users on auth pages', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockNextUrl.pathname = '/auth/signup';

    const { proxy } = await import('@/proxy');
    const result = await proxy(mockRequest as never);
    expect(result.status).toBeUndefined();
  });
});
