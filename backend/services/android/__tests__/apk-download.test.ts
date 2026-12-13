import { describe, expect, it, vi } from 'vitest';

import {
  APK_CACHE_CONTROL,
  apkDownload,
  apkObjectUrl,
  apkResponseHeaders,
  isApkName,
} from '@/backend/services/android/apk-download';

const BASE = 'https://example.supabase.co';
const FILE = 'royaraqamia-1.9.0.apk';

function upstream(
  headers: Record<string, string> = {},
  status = 200,
  body: BodyInit | null = 'apk'
) {
  return new Response(status === 206 || status === 200 ? body : null, { status, headers });
}

describe('the file the site publishes', () => {
  it('accepts only the versioned name the manifest mints', () => {
    expect(isApkName(FILE)).toBe(true);
    expect(isApkName('royaraqamia-1.9.apk')).toBe(false);
    expect(isApkName('royaraqamia-latest.apk')).toBe(false);
    expect(isApkName('../royaraqamia-1.9.0.apk')).toBe(false);
    expect(isApkName('latest.json')).toBe(false);
  });

  it('addresses the public object, and only the public object', () => {
    expect(apkObjectUrl(BASE, FILE)).toBe(
      'https://example.supabase.co/storage/v1/object/public/android/royaraqamia-1.9.0.apk'
    );
    expect(apkObjectUrl(`${BASE}/`, FILE)).not.toContain('//storage');
    expect(apkObjectUrl(BASE, 'royaraqamia-2.0.0.apk?x=1')).toContain('%3Fx%3D1');
  });
});

describe('the answer the edge stores', () => {
  it('keeps the bytes and the validators, and nothing else', () => {
    const headers = apkResponseHeaders(
      new Headers({
        'content-length': '17476444',
        etag: '"abc"',
        'last-modified': 'Sun, 13 Dec 2026 05:05:56 GMT',
        'set-cookie': '__cf_bm=1; Domain=supabase.co',
        'sb-gateway-mode': 'direct',
        'sb-project-ref': 'ievboaylytxgtijconak',
        'alt-svc': 'h3=":443"',
        'report-to': '{"group":"cf-nel"}',
      })
    );

    expect(headers).toEqual({
      'Content-Type': 'application/vnd.android.package-archive',
      'Cache-Control': APK_CACHE_CONTROL,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'content-length': '17476444',
      etag: '"abc"',
      'last-modified': 'Sun, 13 Dec 2026 05:05:56 GMT',
    });
  });

  it('grants the edge a year and immutable bytes', () => {
    expect(APK_CACHE_CONTROL).toContain('s-maxage=31536000');
    expect(APK_CACHE_CONTROL).toContain('immutable');
  });
});

describe('apkDownload', () => {
  it('refuses a name the site never published without touching the bucket', async () => {
    const fetcher = vi.fn();
    const response = await apkDownload({ file: 'latest.json', base: BASE, fetcher });

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('answers 404 without storage configured, and does not cache it', async () => {
    const response = await apkDownload({ file: FILE, fetcher: vi.fn() });

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('streams the file with this app’s cache policy, not the bucket’s cookie', async () => {
    const fetcher = vi.fn(async () =>
      upstream({ 'content-length': '3', 'set-cookie': '__cf_bm=1; Domain=supabase.co' })
    );

    const response = await apkDownload({ file: FILE, base: BASE, fetcher });

    expect(fetcher).toHaveBeenCalledWith(
      'https://example.supabase.co/storage/v1/object/public/android/royaraqamia-1.9.0.apk',
      expect.objectContaining({ method: 'GET', cache: 'no-store', credentials: 'omit' })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(APK_CACHE_CONTROL);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(await response.text()).toBe('apk');
  });

  it('passes a range through, so a resumed install gets 206 and its range back', async () => {
    const fetcher = vi.fn(async () =>
      upstream({ 'content-range': 'bytes 0-2/3', 'content-length': '3' }, 206)
    );

    const response = await apkDownload({ file: FILE, base: BASE, range: 'bytes=0-2', fetcher });

    expect(fetcher).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: { range: 'bytes=0-2' } })
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 0-2/3');
  });

  it('does not let a transient bucket failure be remembered for a year', async () => {
    const fetcher = vi.fn(async () => upstream({}, 500));
    const response = await apkDownload({ file: FILE, base: BASE, fetcher });

    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('treats an unreachable bucket the same way', async () => {
    const fetcher = vi.fn(async () => {
      throw new Error('ECONNRESET');
    });
    const response = await apkDownload({ file: FILE, base: BASE, fetcher });

    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
