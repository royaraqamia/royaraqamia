import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DISCOVERED_PROBE_ROUTES,
  PRIVATE_PATHS,
  PUBLIC_PATHS,
  discoverProbeFrom,
  findApk,
  isCacheHit,
  privateVerdict,
  publicVerdict,
} from '../check-edge-cache.mjs';

describe('isCacheHit', () => {
  it('treats HIT and REVALIDATED as served by the edge', () => {
    expect(isCacheHit('HIT')).toBe(true);
    expect(isCacheHit('hit')).toBe(true);
    expect(isCacheHit('REVALIDATED')).toBe(true);
  });

  it('treats DYNAMIC, MISS, BYPASS and a missing header as not cached', () => {
    for (const status of ['DYNAMIC', 'MISS', 'BYPASS', 'EXPIRED', undefined, null]) {
      expect(isCacheHit(status)).toBe(false);
    }
  });
});

describe('publicVerdict', () => {
  it('passes a 200 served from the edge', () => {
    expect(publicVerdict({ status: 200, cache: 'HIT' })).toEqual({ ok: true, reason: 'HIT' });
  });

  it('fails a public document the edge did not cache', () => {
    const verdict = publicVerdict({ status: 200, cache: 'DYNAMIC' });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('DYNAMIC');
  });

  it('fails a public path that does not answer 200', () => {
    expect(publicVerdict({ status: 307, cache: 'HIT' }).ok).toBe(false);
  });
});

describe('privateVerdict', () => {
  it('passes a private path the edge did not store', () => {
    expect(privateVerdict({ path: '/api/me', cache: 'DYNAMIC' }).ok).toBe(true);
  });

  it('fails a private path the edge stored', () => {
    expect(privateVerdict({ path: '/notifications', cache: 'HIT' }).ok).toBe(false);
  });

  it('requires the feed to keep its private, no-store header', () => {
    expect(
      privateVerdict({ path: '/community', cache: 'DYNAMIC', cacheControl: 'private, no-store' }).ok
    ).toBe(true);
    expect(
      privateVerdict({ path: '/community', cache: 'DYNAMIC', cacheControl: 'public, s-maxage=300' })
        .ok
    ).toBe(false);
  });

  it('requires a profile to keep its private, no-store header', () => {
    expect(
      privateVerdict({ path: '/u/slah-talb', cache: 'DYNAMIC', cacheControl: 'private, no-store' })
        .ok
    ).toBe(true);
    expect(
      privateVerdict({
        path: '/u/slah-talb',
        cache: 'DYNAMIC',
        cacheControl: 'public, s-maxage=300',
      }).ok
    ).toBe(false);
  });

  it('requires the account shells to stay private to the device, not banned from it (#1985)', () => {
    // The edge must not store them; the device's worker cache may, and needs to
    // in order to be able to replace its copy. `private` without `no-store` is
    // the whole posture, so both the production value and the strict form pass.
    for (const path of ['/account', '/account/faq', '/account/plan', '/account/links']) {
      expect(
        privateVerdict({
          path,
          cache: 'DYNAMIC',
          cacheControl: 'private, max-age=0, must-revalidate',
        }).ok
      ).toBe(true);
      expect(privateVerdict({ path, cache: 'DYNAMIC', cacheControl: 'private, no-store' }).ok).toBe(
        true
      );
    }
  });

  it('fails a private path whose header promises a shared cache the edge refused', () => {
    for (const path of ['/account', '/account/faq', '/api/me']) {
      const verdict = privateVerdict({
        path,
        cache: 'DYNAMIC',
        cacheControl: 'public, s-maxage=31536000',
      });
      expect(verdict.ok).toBe(false);
      expect(verdict.reason).toContain('promises a shared cache');
    }
    expect(
      privateVerdict({ path: '/account', cache: 'DYNAMIC', cacheControl: 's-maxage=60' }).ok
    ).toBe(false);
  });

  it('requires the private community API siblings to keep no-store', () => {
    for (const path of [
      '/api/community/following',
      '/api/community/members',
      '/api/community/search',
      '/api/community/sync',
    ]) {
      expect(privateVerdict({ path, cache: 'DYNAMIC', cacheControl: 'no-store' }).ok).toBe(true);
      expect(
        privateVerdict({ path, cache: 'DYNAMIC', cacheControl: 'private, max-age=0' }).ok
      ).toBe(false);
      expect(privateVerdict({ path, cache: 'HIT', cacheControl: 'no-store' }).ok).toBe(false);
    }
  });

  it('makes the chats composer declare its own posture, not inherit the list’s (#2451)', () => {
    const verdict = privateVerdict({
      path: '/chats/new?to=royaraqamia',
      cache: 'DYNAMIC',
      cacheControl: 's-maxage=31536000',
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('promises a shared cache');
    expect(
      privateVerdict({
        path: '/chats/new?to=royaraqamia',
        cache: 'DYNAMIC',
        cacheControl: 'private, max-age=0, must-revalidate',
      }).ok
    ).toBe(true);
  });
});

describe('the APK probe', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const manifest = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('follows the apkUrl the manifest names, so a release is covered without a code change', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        manifest({ apkUrl: 'https://royaraqamia.com/android/royaraqamia-1.9.0.apk' })
      )
    );

    await expect(findApk('https://royaraqamia.com')).resolves.toBe(
      '/android/royaraqamia-1.9.0.apk'
    );
  });

  it('refuses an address that is not an https download on the site', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => manifest({ apkUrl: 'https://example.supabase.co/bucket/other.bin' }))
    );
    await expect(findApk('https://royaraqamia.com')).resolves.toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => manifest({ apkUrl: 'http://royaraqamia.com/app.apk' }))
    );
    await expect(findApk('https://royaraqamia.com')).resolves.toBeNull();
  });

  it('reports no APK when the manifest is missing or unreadable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => manifest({}, 404))
    );
    await expect(findApk('https://royaraqamia.com')).resolves.toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => manifest({ apkUrl: 42 }))
    );
    await expect(findApk('https://royaraqamia.com')).resolves.toBeNull();
  });
});

describe('the optimizer probe discovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the media optimizer as a discovered probe rather than a fixed path', () => {
    expect(DISCOVERED_PROBE_ROUTES).toContain('/api/media/optimize');
    expect(PUBLIC_PATHS.some((path) => path.startsWith('/api/media/optimize'))).toBe(false);
  });

  it('finds and decodes the first /api/media/optimize URL a public page emits', async () => {
    const html =
      '<img src="/api/media/optimize?url=https%3A%2F%2Fabc.supabase.co%2Fcover.webp&amp;w=576&amp;q=75">';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
      )
    );

    await expect(
      discoverProbeFrom('https://royaraqamia.com', '/community', '/api/media/optimize')
    ).resolves.toBe(
      '/api/media/optimize?url=https%3A%2F%2Fabc.supabase.co%2Fcover.webp&w=576&q=75'
    );
  });

  it('reports no discovered URL when the page is missing it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<img src="/other">', { status: 200 }))
    );
    await expect(
      discoverProbeFrom('https://royaraqamia.com', '/community', '/api/media/optimize')
    ).resolves.toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 }))
    );
    await expect(
      discoverProbeFrom('https://royaraqamia.com', '/community', '/api/media/optimize')
    ).resolves.toBeNull();
  });
});

describe('the path lists', () => {
  const PUBLIC_API = new Set([
    '/api/rates/board',
    '/api/community/index',
    '/api/community/post-3',
    '/api/plans/catalog',
    '/api/consultation/packages',
    '/api/training/cohorts',
    '/api/athkar',
    '/api/version',
    '/api/u/royaraqamia',
  ]);

  it('never lists an authenticated or personalized surface as public', () => {
    for (const path of PUBLIC_PATHS) {
      if (path.startsWith('/api/')) {
        expect(PUBLIC_API.has(path)).toBe(true);
      }
      expect(path.startsWith('/account')).toBe(false);
      expect(path.startsWith('/admin')).toBe(false);
      expect(path.startsWith('/u/')).toBe(false);
      expect(path).not.toBe('/community/following');
      // ADR-0244's amendment made the list and the picker data-free public
      // documents; the thread and the composer stayed private (#2451).
      if (path.startsWith('/chats/')) expect(path).toBe('/chats/start');
    }
  });

  it('probes a concrete published post sample for the public post API (#2570)', () => {
    expect(PUBLIC_PATHS).toContain('/api/community/post-3');
    expect(PUBLIC_PATHS).not.toContain('/api/community/[slug]');
    expect(PUBLIC_PATHS).not.toContain('/api/community/');
  });

  it('checks the community API siblings on the private side', () => {
    for (const path of [
      '/api/community/following',
      '/api/community/members',
      '/api/community/search',
      '/api/community/sync',
    ]) {
      expect(PRIVATE_PATHS).toContain(path);
      expect(PUBLIC_PATHS).not.toContain(path);
    }
  });

  it('probes the two chats documents the rule mints, and the thread beside them', () => {
    expect(PUBLIC_PATHS).toContain('/chats');
    expect(PUBLIC_PATHS).toContain('/chats/start');
    expect(PRIVATE_PATHS.some((path) => path.startsWith('/chats/'))).toBe(true);
    expect(PRIVATE_PATHS).toContain('/chats/new?to=royaraqamia');
    expect(PRIVATE_PATHS).not.toContain('/chats');
  });

  it('probes the product roots the dashboard already caches (#2451)', () => {
    for (const path of [
      '/cards',
      '/notes',
      '/habitflow',
      '/spendtrack',
      '/scan',
      '/quran',
      '/athkar',
      '/news',
      '/rates',
    ]) {
      expect(PUBLIC_PATHS).toContain(path);
    }
  });

  it('checks the feed and the member surfaces on the private side', () => {
    expect(PRIVATE_PATHS).toContain('/community/following');
    expect(PRIVATE_PATHS).toContain('/notifications');
    expect(PRIVATE_PATHS).toContain('/api/me');
    expect(PRIVATE_PATHS).toContain('/api/community/following');
  });

  it('checks the prerendered account shells on the private side', () => {
    for (const path of [
      '/account',
      '/account/faq',
      '/account/plan',
      '/account/submissions',
      '/account/news',
      '/account/links',
    ]) {
      expect(PRIVATE_PATHS).toContain(path);
      expect(PUBLIC_PATHS).not.toContain(path);
    }
  });
});
