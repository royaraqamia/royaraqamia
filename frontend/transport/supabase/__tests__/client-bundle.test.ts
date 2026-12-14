import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn((_url: string, _key: string, _options?: unknown) => ({ auth: {} })),
}));
const { createBrowserClientMock } = vi.hoisted(() => ({
  createBrowserClientMock: vi.fn(() => ({ auth: {} })),
}));

vi.mock('@supabase/supabase-js', () => ({ createClient: createClientMock }));
vi.mock('@supabase/ssr', () => ({ createBrowserClient: createBrowserClientMock }));

async function loadClient() {
  vi.resetModules();
  return import('@/frontend/transport/supabase/client');
}

const STATE = {
  signedIn: true,
  accessToken: 'access-1',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  generation: 1,
  userId: 'u-1',
  user: { id: 'u-1', email: 'a@example.com' },
};

function installBridge(
  refreshOutcome: unknown = {
    ok: true,
    state: { ...STATE, accessToken: 'access-2', generation: 2 },
  }
) {
  const callbacks = new Map<string, (raw: string) => void>();
  (globalThis as { RoyShellAuth?: unknown }).RoyShellAuth = {
    state: () => JSON.stringify(STATE),
    call: (id: string, _method: string) => {
      callbacks.set(id, () => undefined);
      queueMicrotask(() => {
        const callback = (globalThis as { __royaAuthCallback?: (id: string, raw: string) => void })
          .__royaAuthCallback;
        callback?.(id, JSON.stringify(refreshOutcome));
      });
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('location', { origin: 'https://localhost' });
  (globalThis as { RoyShellAuth?: unknown }).RoyShellAuth = {
    state: () => JSON.stringify(STATE),
    call: () => undefined,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, 'RoyShellAuth');
});

describe('the bundled Supabase client (#2509)', () => {
  it('builds a token-scoped client with no cookie session and a custom access token', async () => {
    const { createClient } = await loadClient();

    await createClient();

    expect(createBrowserClientMock).not.toHaveBeenCalled();
    expect(createClientMock).toHaveBeenCalledTimes(1);
    const options = createClientMock.mock.calls[0]?.[2] as {
      auth?: { persistSession?: boolean; autoRefreshToken?: boolean };
      accessToken?: () => Promise<string | null>;
      global?: { fetch?: typeof fetch };
    };
    expect(options.auth).toMatchObject({ persistSession: false, autoRefreshToken: false });
    expect(typeof options.accessToken).toBe('function');
    await expect(options.accessToken?.()).resolves.toBe('access-1');
    expect(typeof options.global?.fetch).toBe('function');
  });

  it('retries one 401 with the renewed token through the client fetch seam', async () => {
    installBridge();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ status: 401 })
      .mockResolvedValueOnce({ status: 200 });
    vi.stubGlobal('fetch', fetch);
    const { createClient } = await loadClient();
    await createClient();
    const options = createClientMock.mock.calls[0]?.[2] as {
      global?: { fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> };
    };

    const response = await options.global!.fetch!('https://project.supabase.co/rest/v1/x', {
      headers: { Authorization: 'Bearer access-1' },
    });

    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    const retryHeaders = new Headers(fetch.mock.calls[1]?.[1]?.headers);
    expect(retryHeaders.get('authorization')).toBe('Bearer access-2');
  });
});
