import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetNativeAuthForTests } from '@/frontend/shared/native-auth';

import {
  ApiError,
  fetchAuthorized,
  isResponseKeepable,
  request,
  requestAnswer,
  requestWithMeta,
  transportUrl,
} from '@/frontend/transport/http';

const NETWORK_MESSAGE = 'تعذّر الاتصال بالخادم. تحقّق من اتصالك ثم أعد المحاولة.';
const FALLBACK_MESSAGE = 'تعذّر إتمام الطلب. أعد المحاولة.';

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  };
}

async function captureError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected request() to reject');
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetNativeAuthForTests();
});

describe('transportUrl', () => {
  it('leaves a same-origin read alone on the site', () => {
    expect(transportUrl('/api/rates/board')).toBe('/api/rates/board');
    expect(transportUrl('/api/news/board?date=2026-12-14')).toBe('/api/news/board?date=2026-12-14');
  });

  it('addresses the live origin from the bundle (#2505)', () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    expect(transportUrl('/api/rates/board')).toBe('https://royaraqamia.com/api/rates/board');
  });

  it('never moves an absolute URL or a protocol-relative one', () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    expect(transportUrl('https://example.test/x')).toBe('https://example.test/x');
    expect(transportUrl('//example.test/x')).toBe('//example.test/x');
  });

  it('sends the prefixed URL to fetch, so the origin seam is the only change', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetch);

    await request('/api/rates/board');

    expect(fetch).toHaveBeenCalledWith(
      'https://royaraqamia.com/api/rates/board',
      expect.objectContaining({ headers: expect.any(Headers) })
    );
  });

  it('waits for the native session restore before sending a bundle read', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, { success: true }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('RoyShellAuth', {
      state: () =>
        JSON.stringify({
          signedIn: false,
          accessToken: null,
          expiresAt: 0,
          generation: 0,
          userId: null,
          user: null,
        }),
      call: (id: string, method: string) => {
        expect(method).toBe('restore');
        (
          globalThis as { __royaAuthCallback?: (id: string, raw: string) => void }
        ).__royaAuthCallback?.(
          id,
          JSON.stringify({
            ok: true,
            state: {
              signedIn: true,
              accessToken: 'restored-token',
              expiresAt: Date.now() + 60_000,
              generation: 1,
              userId: 'u-1',
              user: { id: 'u-1' },
            },
          })
        );
      },
    });

    await request('/api/me');

    const headers = fetch.mock.calls[0]?.[1]?.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer restored-token');
  });
});

describe('fetchAuthorized', () => {
  it('moves a root-relative read to the live origin from the bundle', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetch);

    await fetchAuthorized('/api/chats/1/assistant', { method: 'POST' });

    expect(fetch).toHaveBeenCalledWith(
      'https://royaraqamia.com/api/chats/1/assistant',
      expect.objectContaining({ method: 'POST' })
    );
  });
});

describe('request', () => {
  it('turns a rejected fetch into an Arabic ApiError with no status', async () => {
    const cause = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(cause));

    const error = await captureError(request('/api/community/posts'));

    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe(NETWORK_MESSAGE);
    expect(error.status).toBeUndefined();
    expect(error.isNetworkError).toBe(true);
    expect(error.cause).toBe(cause);
  });

  /**
   * #2303: a caller that aborts its own read is not reporting an outage. The
   * picker aborts the term it replaced, and the sentence «تعذّر الاتصال» may not
   * be drawn for a word nobody is asking about any more.
   */
  it('leaves an aborted read as the abort it was', async () => {
    const cause = Object.assign(new Error('The operation was aborted.'), {
      name: 'AbortError',
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(cause));

    await expect(request('/api/chats/members?q=sa')).rejects.toBe(cause);
  });

  it('falls back to Arabic when a 500 has no body to read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: vi.fn().mockRejectedValue(new SyntaxError('Unexpected end of JSON input')),
      })
    );

    const error = await captureError(request('/api/spendtrack/categories'));

    expect(error.message).toBe(FALLBACK_MESSAGE);
    expect(error.status).toBe(500);
    expect(error.isNetworkError).toBe(false);
  });

  it('falls back to Arabic when a 500 body carries no message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(500, {})));

    const error = await captureError(request('/api/linksnap/links'));

    expect(error.message).toBe(FALLBACK_MESSAGE);
    expect(error.status).toBe(500);
  });

  it('keeps a server-provided error verbatim', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(400, { success: false, error: 'رسالة عربية' }))
    );

    const error = await captureError(request('/api/scanner/scans'));

    expect(error.message).toBe('رسالة عربية');
    expect(error.status).toBe(400);
    expect(error.isNetworkError).toBe(false);
  });

  it('accepts a server-provided message when there is no error field', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(jsonResponse(503, { success: false, message: 'الخدمة متوقفة مؤقتًا.' }))
    );

    const error = await captureError(request('/api/community/posts'));

    expect(error.message).toBe('الخدمة متوقفة مؤقتًا.');
    expect(error.status).toBe(503);
  });

  it('hands a 426 floor to the native update card before it throws', async () => {
    const required = vi.fn();
    vi.stubGlobal('RoyShellUpdate', { required });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(426, {
          success: false,
          code: 'app_update_required',
          error: 'يلزم تحديث التَّطبيق للمتابعة.',
          minimumVersionCode: 20042,
        })
      )
    );

    const error = await captureError(request('/api/me'));

    expect(required).toHaveBeenCalledWith(20042);
    expect(error.status).toBe(426);
    expect(error.message).toBe('يلزم تحديث التَّطبيق للمتابعة.');
    vi.unstubAllGlobals();
  });

  it('names an update even when a 426 body carries no floor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(426, {})));

    const error = await captureError(request('/api/me'));

    expect(error.status).toBe(426);
    expect(error.message).toBe('يلزم تحديث التَّطبيق للمتابعة.');
    vi.unstubAllGlobals();
  });

  it('still throws for success:false on a 200 response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { success: false, error: 'تعذّر الحفظ.' }))
    );

    const error = await captureError(request('/api/account/profile'));

    expect(error.message).toBe('تعذّر الحفظ.');
    expect(error.status).toBe(200);
  });

  it('returns the parsed body unchanged on success', async () => {
    const body = { success: true, data: { id: 'abc' } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, body)));

    await expect(request('/api/community/posts')).resolves.toEqual(body);
  });
});
/**
 * The snapshot writer's half of the redaction rule (#555).
 *
 * A public surface keeps the answer it rendered, but only when the server did
 * not forbid a copy: `no-store` and `private` are exactly that prohibition, and
 * an absent header is not one. This is where the prohibition is read, beside the
 * response that carries it.
 */
describe('requestWithMeta', () => {
  it('reports a public answer as keepable and returns its body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'Cache-Control': 'public, max-age=0, must-revalidate' }),
        json: vi.fn().mockResolvedValue({ value: 1 }),
      })
    );

    await expect(requestWithMeta<{ value: number }>('/api/news/board')).resolves.toEqual({
      data: { value: 1 },
      keepable: true,
    });
  });

  it.each(['no-store', 'private, max-age=0', 'max-age=0, private'])(
    'reports %s as not keepable',
    async (cacheControl: string) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers({ 'Cache-Control': cacheControl }),
          json: vi.fn().mockResolvedValue({ value: 1 }),
        })
      );

      const result = await requestWithMeta('/api/news/board');

      expect(result.keepable).toBe(false);
    }
  );

  it('treats an absent header as no prohibition', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: vi.fn().mockResolvedValue({}),
      })
    );

    await expect(requestWithMeta('/api/news/board')).resolves.toMatchObject({ keepable: true });
  });

  it('keeps the error contract of the plain request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: vi.fn().mockResolvedValue({ error: 'حدث خطأ' }),
      })
    );

    const error = await captureError(requestWithMeta('/api/news/board'));

    expect(error.status).toBe(500);
    expect(error.message).toBe('حدث خطأ');
  });

  it('carries the server refusal code and its Retry-After on the error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({ 'Retry-After': '120' }),
        json: vi.fn().mockResolvedValue({
          success: false,
          code: 'rate_limited',
          error: 'تم تجاوز الحد',
        }),
      })
    );

    const error = await captureError(request('/api/push/subscribe'));

    expect(error.status).toBe(429);
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfterMs).toBe(120_000);
  });

  it('reads a Retry-After date as well as seconds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({ 'Retry-After': new Date(Date.now() + 60_000).toUTCString() }),
        json: vi.fn().mockResolvedValue({ success: false }),
      })
    );

    const error = await captureError(request('/api/push/subscribe'));

    expect(error.retryAfterMs).toBeGreaterThan(50_000);
    expect(error.retryAfterMs).toBeLessThanOrEqual(60_000);
  });

  it('is the same decision isResponseKeepable makes', () => {
    expect(isResponseKeepable({ headers: new Headers() } as Response)).toBe(true);
    expect(
      isResponseKeepable({ headers: new Headers({ 'cache-control': 'no-store' }) } as Response)
    ).toBe(false);
  });
});

describe('requestAnswer', () => {
  it('hands a success:false answer over instead of throwing the fields away', async () => {
    const body = { success: false, error: 'تم تجاوز الحد المسموح.', rateLimited: true };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, body)));

    await expect(requestAnswer('/api/certificates/verify')).resolves.toEqual({
      data: body,
      keepable: true,
    });
  });

  it('still throws for an HTTP failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { success: false, error: 'خطأ' }))
    );

    const error = await captureError(requestAnswer('/api/certificates/verify'));

    expect(error.status).toBe(500);
    expect(error.message).toBe('خطأ');
  });
});
