import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, fetchAuthorized, request } from '@/frontend/transport/http';
import { resetNativeAuthForTests } from '@/frontend/shared/native-auth';

const STATE = {
  signedIn: true,
  accessToken: 'access-1',
  expiresAt: 2_000,
  generation: 1,
  userId: 'u-1',
  user: { id: 'u-1', email: 'a@example.com' },
};

const RENEWED = { ...STATE, accessToken: 'access-2', generation: 2 };

function installBridge(refresh: () => Promise<unknown>) {
  const calls: string[] = [];
  const callback = (id: string, result: unknown) => {
    (globalThis as { __royaAuthCallback?: (id: string, raw: string) => void }).__royaAuthCallback?.(
      id,
      JSON.stringify(result)
    );
  };
  (globalThis as { RoyShellAuth?: unknown }).RoyShellAuth = {
    state: () => JSON.stringify(STATE),
    call: (id: string, method: string) => {
      calls.push(method);
      if (method === 'refresh') {
        void refresh().then((result) => callback(id, result));
      }
    },
  };
  return calls;
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: vi.fn().mockResolvedValue(body),
  };
}

beforeEach(() => {
  resetNativeAuthForTests();
  vi.stubGlobal('location', { origin: 'https://localhost' });
});

afterEach(() => {
  resetNativeAuthForTests();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, 'RoyShellAuth');
});

describe('the bundled transport credential (#2509)', () => {
  it('sends the shell access token as a Bearer header and addresses the live origin', async () => {
    installBridge(() => Promise.resolve({ ok: false, state: STATE }));
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetch);

    await request('/api/me');

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://royaraqamia.com/api/me');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer access-1');
  });

  it('carries the same token and live origin on a raw fetch for streaming callers', async () => {
    installBridge(() => Promise.resolve({ ok: false, state: STATE }));
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal('fetch', fetch);

    await fetchAuthorized('/api/chats/1/turns/t/events', { headers: { 'Last-Event-ID': '4' } });

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://royaraqamia.com/api/chats/1/turns/t/events');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer access-1');
    expect(headers.get('last-event-id')).toBe('4');
  });

  it('renews once across concurrent 401s and retries each request with the new token', async () => {
    const calls = installBridge(
      () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, state: RENEWED }), 10))
    );
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get('authorization');
      return auth === 'Bearer access-2'
        ? jsonResponse(200, { ok: true })
        : jsonResponse(401, { error: 'expired' });
    });
    vi.stubGlobal('fetch', fetch);

    const answers = await Promise.all([request('/api/me'), request('/api/me')]);

    expect(answers).toEqual([{ ok: true }, { ok: true }]);
    expect(calls.filter((method) => method === 'refresh')).toHaveLength(1);
    const authHeaders = fetch.mock.calls.map(([, init]) =>
      new Headers((init as RequestInit).headers).get('authorization')
    );
    expect(authHeaders.filter((value) => value === 'Bearer access-1')).toHaveLength(2);
    expect(authHeaders.filter((value) => value === 'Bearer access-2')).toHaveLength(2);
  });

  it('surfaces the 401 when the refresh was unreachable, without a second network call', async () => {
    installBridge(() => Promise.resolve({ ok: false, reason: 'unreachable', state: STATE }));
    const fetch = vi.fn().mockResolvedValue(jsonResponse(401, { error: 'expired' }));
    vi.stubGlobal('fetch', fetch);

    await expect(request('/api/me')).rejects.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the site browser behaviour: no Bearer and no refresh off the bundle origin', async () => {
    vi.stubGlobal('location', { origin: 'https://royaraqamia.com' });
    const calls = installBridge(() => Promise.resolve({ ok: true, state: RENEWED }));
    const fetch = vi.fn().mockResolvedValue(jsonResponse(401, { error: 'expired' }));
    vi.stubGlobal('fetch', fetch);

    await expect(request('/api/me')).rejects.toBeInstanceOf(ApiError);
    expect(calls).toEqual([]);
    const [, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('authorization')).toBeNull();
  });
});
