/* global URL */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = readFileSync(resolve(ROOT, 'public', 'sw-routing.js'), 'utf8');

function load() {
  const sandbox = { URL };
  sandbox.self = sandbox;
  vm.runInNewContext(SOURCE, sandbox, { filename: 'sw-routing.js' });
  return sandbox.SWRouting;
}

const routing = load();

function u(path) {
  return new URL(`https://site.example${path}`);
}

function response(overrides = {}) {
  const values = {
    'cache-control': overrides.cacheControl ?? null,
    'content-range': overrides.contentRange ?? null,
  };
  return {
    status: overrides.status ?? 200,
    headers: { get: (key) => values[key] ?? null },
  };
}

function request(overrides = {}) {
  return {
    mode: 'cors',
    method: 'GET',
    headers: { get: () => null },
    ...overrides,
  };
}

describe('sw-routing predicates', () => {
  it('classifies Next static assets, RSC payloads and fonts', () => {
    expect(routing.isNextStaticAsset(u('/_next/static/chunk.js'))).toBe(true);
    expect(routing.isNextStaticAsset(u('/community'))).toBe(false);

    // The App Router marks flight requests with `_rsc` (one underscore).
    expect(routing.isRSCPayload(u('/community?_rsc=abc'))).toBe(true);
    expect(routing.isRSCPayload(u('/community?__rsc=abc'))).toBe(false);
    expect(routing.isRSCPayload(u('/_next/data/build/x.json'))).toBe(true);
    expect(routing.isRSCPayload(u('/rates'))).toBe(false);

    expect(routing.isFont(u('/fonts/ibm.woff2'))).toBe(true);
    expect(routing.isFont(u('/_next/static/font.ttf'))).toBe(true);
    expect(routing.isFont(u('/api/community'))).toBe(false);
  });

  it('classifies icons, images and next/image endpoints', () => {
    expect(routing.isIcon(u('/icons/icon-192x192.png'))).toBe(true);
    expect(routing.isImage(u('/01.webp'))).toBe(true);
    expect(routing.isImage(u('/community/x'))).toBe(false);
    expect(routing.isNextImage(u('/_next/image?url=x'))).toBe(true);
    expect(routing.isApiCall(u('/api/rates'))).toBe(true);
  });

  it('classifies the APK as a download rather than a document', () => {
    expect(routing.isDownload(u('/android/royaraqamia-1.3.0.apk'))).toBe(true);
    expect(routing.isDownload(u('/android/royaraqamia-1.3.0.APK?x=1'))).toBe(true);
    // The manifest beside it stays a normal, freshness-sensitive read.
    expect(routing.isDownload(u('/android/latest.json'))).toBe(false);
    expect(routing.isDownload(u('/community/a.apk'))).toBe(false);
    expect(routing.isDownload(u('/android/'))).toBe(false);
  });

  it('detects navigations by mode or html accept header', () => {
    expect(routing.isNavigationRequest(request({ mode: 'navigate' }))).toBe(true);
    expect(routing.isNavigationRequest(request({ headers: { get: () => 'text/html' } }))).toBe(
      true
    );
    expect(routing.isNavigationRequest(request())).toBeFalsy();
  });

  it('is never-cache for online-only surfaces', () => {
    for (const path of [
      // The MCP protocol endpoint is an exact entry: a prefix would also swallow
      // `/mcp/guide`, which is a cacheable public document (#450).
      '/mcp',
      '/mcp/connect',
      '/mcp/connect/consent',
      '/mcp/authorize',
      '/mcp/register',
      '/mcp/revoke',
      '/mcp/token',
      '/api/auth/login',
      '/api/admin/users',
      // The admin certificate list and detail carry student names and codes;
      // a cached response would outlive the admin session (ADR-0031).
      '/api/certificates?page=1',
      '/api/certificates/9f1c2b3a-0000-4000-8000-000000000000',
      '/api/push/subscribe',
      '/api/me/retainers',
      '/api/notifications/unread-count',
      '/api/community/posts',
      '/api/community/sync',
      // The auth API keeps its own prefix while the document shells became
      // cacheable (#447): `/auth/api/session` is session state and must never
      // reach shared Cache Storage.
      '/auth/api/session',
      '/auth/api/login',
      '/auth/callback',
      '/admin/training',
      // The product dashboard roots are cached shells since #449 (ADR-0073);
      // their APIs keep the prefix.
      '/habitflow/api/habits',
      '/spendtrack/api/sync',
      '/linksnap/api/links',
      '/linksnap/api/admin/stats',
      '/habitflow/api/auth/user',
      '/api/training/cohorts',
      '/api/project-requests/abc',
      '/api/retainers/abc',
      '/api/consultation/bookings',
      // The scan history is a per-account read: never Cache Storage (#1430).
      '/api/scan/history',
      // The Quran pull carries bookmarks and a reading position; a shared
      // cache would replay them to the next identity on the device (#392).
      '/quran/api/sync',
    ]) {
      expect(routing.isNeverCache(u(path))).toBe(true);
    }
  });

  it('caches the product dashboard shells and never their APIs (#449)', () => {
    // `app/<tool>/(app)/page.tsx` is served at `/<tool>` and is now a static,
    // data-free shell painted from the Local Store (ADR-0073), so the document
    // rides the SWR cache while every account-bearing read underneath it keeps
    // its own prefix.
    for (const path of [
      '/habitflow',
      '/spendtrack',
      '/linksnap',
      '/account/blocked',
      '/linksnap/unlock/ABC',
    ]) {
      expect(routing.isNeverCache(u(path))).toBe(false);
    }
  });

  it('stores the data-free chat shells through the runtime cache (#1128)', () => {
    // `/notifications` and the thread are `force-dynamic`, so Next answers
    // `no-store`; the chats list and the new-conversation screen prerender now
    // but stay out of the precache list, so the worker still stores them at
    // runtime. All paint every row on the client from the Local Store, and the
    // sign-out purge removes them with the rest of the runtime cache.
    for (const path of ['/notifications', '/chats', '/chats/c-1', '/chats/new']) {
      expect(routing.isRuntimeShell(u(path))).toBe(true);
    }
    for (const path of [
      '/notifications/foo',
      '/chats-archive',
      '/api/chats',
      '/api/notifications',
    ]) {
      expect(routing.isRuntimeShell(u(path))).toBe(false);
    }
  });

  it('keeps one viewer’s screens out of the shared cache (#1370)', () => {
    // `/community/following` is the member's own feed, and `/u/...` renders the
    // viewer's standing with that member plus their private follow lists. Both
    // are rendered for the session, so a cached copy is one visitor's screen
    // handed to the next. The hub at `/community` is one public document.
    for (const path of [
      '/community/following',
      '/community/following?cursor=next',
      '/community/following/',
      '/u',
      '/u/ayham-alali',
      '/u/ayham-alali/followers',
      '/u/ayham-alali/following?page=2',
    ]) {
      expect(routing.isViewerDocument(u(path))).toBe(true);
    }
    for (const path of [
      // A post detail is public content (ISR), not the feed.
      '/community/lead',
      '/community',
      // A prefix must not swallow a neighbour: `/u` is a segment, not `/use`.
      '/user-guide',
      '/rates',
      '/',
    ]) {
      expect(routing.isViewerDocument(u(path))).toBe(false);
    }
  });

  it('never substitutes another route’s document for a per-viewer screen (#1370)', () => {
    // The screen list is the viewer's own pages plus the runtime shells (#1128):
    // their exact entries still answer, but an ancestor may not stand in for
    // them — `/notifications` used to be answered with the homepage.
    for (const path of [
      '/community/following',
      '/u/ayham-alali/followers',
      '/notifications',
      '/chats/c-1',
    ]) {
      expect(routing.isPerViewerRoute(u(path))).toBe(true);
    }
    for (const path of ['/community/lead', '/quran/7', '/rates', '/admin']) {
      expect(routing.isPerViewerRoute(u(path))).toBe(false);
    }
  });

  it('allows the public read surfaces to be cached', () => {
    for (const path of [
      '/',
      '/community/x',
      '/rates',
      '/verify/ABC',
      '/api/rates',
      '/api/community',
      // The account shells ride the SWR cache since #448: the guard and the
      // server-owned reads live client-side, so the document carries no
      // fragment one user could leave for the next (ADR-0031's amendment).
      '/account',
      '/account/submissions',
      '/account/faq',
    ]) {
      expect(routing.isNeverCache(u(path))).toBe(false);
    }
  });

  it('caches the Phase 3 shells and keeps their actions online-only (#450)', () => {
    // `/consultation/book` is a data-free document since #450: its reads are on
    // the never-cache `/api/consultation` prefix, and the submitting action
    // stays a live server call. `/mcp/guide` is instructions alone, so it left
    // the `/mcp` prefix that the protocol endpoint and the consent document
    // still hold. `/downloader` was the third shell here until the product
    // retired and the route became a redirect (#1948).
    for (const path of ['/consultation/book', '/mcp/guide']) {
      expect(routing.isNeverCache(u(path))).toBe(false);
    }
  });

  it('refuses to cache no-store / no-cache responses', () => {
    expect(routing.isCacheable(response({ cacheControl: 'no-store' }))).toBe(false);
    expect(routing.isCacheable(response({ cacheControl: 'no-cache' }))).toBe(false);
    expect(routing.isCacheable(response({ cacheControl: 'public, max-age=60' }))).toBe(true);
    expect(routing.isCacheable(response())).toBe(true);
  });

  it('keeps a private response, which bans the edge, not the device (#1985)', () => {
    // Cache Storage is this device's own cache, so `private` is permission, not
    // a ban. Reading it as one made the account shells unreplaceable (#1985).
    expect(
      routing.isCacheable(response({ cacheControl: 'private, max-age=0, must-revalidate' }))
    ).toBe(true);
    expect(routing.isCacheable(response({ cacheControl: 'private' }))).toBe(true);
  });

  it('refuses to cache a range/206 response', () => {
    expect(routing.isCacheable(response({ status: 206, contentRange: 'bytes 0-12/1000' }))).toBe(
      false
    );
    // Some servers answer a Range request with a 200; a content-range header is
    // still a slice of the body and must not be stored under the full key.
    expect(routing.isCacheable(response({ contentRange: 'bytes 0-12/1000' }))).toBe(false);
    expect(routing.isCacheable(response())).toBe(true);
  });

  it('caches an API read only when it opts in with public', () => {
    // The absent header is the bug from #392: it was read as permission.
    expect(routing.isPubliclyCacheable(response())).toBe(false);
    expect(routing.isPubliclyCacheable(response({ cacheControl: 'no-store' }))).toBe(false);
    expect(routing.isPubliclyCacheable(response({ cacheControl: 'private, max-age=0' }))).toBe(
      false
    );
    expect(
      routing.isPubliclyCacheable(response({ cacheControl: 'public, max-age=0, must-revalidate' }))
    ).toBe(true);
    expect(routing.isPubliclyCacheable(response({ cacheControl: 'public, s-maxage=60' }))).toBe(
      true
    );
  });
});

describe('RSC cache keys (#492)', () => {
  /** A request the App Router sends for a live payload (a navigation). */
  function rsc(path, headers = {}) {
    return {
      url: `https://site.example${path}`,
      headers: {
        get: (name) => headers[name.toLowerCase()] ?? null,
      },
    };
  }

  it('folds the router hash into one key, whatever its value', () => {
    // `_rsc` is a hash of the request's own headers, so two navigations from
    // different router states arrive as two URLs for one page.
    expect(routing.cacheKeyFor(rsc('/community?_rsc=aaa'))).toBe(
      routing.cacheKeyFor(rsc('/community?_rsc=bbb'))
    );
    expect(routing.cacheKeyFor(rsc('/community?_rsc=aaa'))).toBe(
      'https://site.example/community?_rsc=1'
    );
  });

  it('keeps the path and the query the caller meant', () => {
    const key = routing.cacheKeyFor(rsc('/community?cursor=next&_rsc=aaa'));
    expect(key).toBe('https://site.example/community?cursor=next&_rsc=1');
    expect(routing.cacheKeyFor(rsc('/community?cursor=other&_rsc=aaa'))).not.toBe(key);
  });

  it('converges whatever position the hash arrives in', () => {
    expect(routing.cacheKeyFor(rsc('/rates?_rsc=aaa&page=2'))).toBe(
      'https://site.example/rates?page=2&_rsc=1'
    );
    expect(routing.cacheKeyFor(rsc('/rates?page=2&_rsc=bbb'))).toBe(
      'https://site.example/rates?page=2&_rsc=1'
    );
  });

  it('never shares a key with the document of the same path', () => {
    // A flight payload served as HTML paints nothing, so the document must keep
    // its own entry.
    const document = routing.cacheKeyFor(rsc('/community'));
    expect(document).toBe('https://site.example/community');
    expect(routing.cacheKeyFor(rsc('/community?_rsc=aaa'))).not.toBe(document);
    expect(routing.cacheKeyFor(rsc('/community?cursor=next'))).not.toBe(document);
  });

  it('keeps a prefetch on its own URL', () => {
    // A prefetched body is partial by design, and Next refuses it as the answer
    // to a navigation (it falls back to a full document load), so a prefetch must
    // never be normalised into the entry a navigation reads.
    expect(routing.cacheKeyFor(rsc('/community?_rsc=aaa', { 'next-router-prefetch': '1' }))).toBe(
      'https://site.example/community?_rsc=aaa'
    );
    expect(
      routing.cacheKeyFor(rsc('/community?_rsc=aaa', { 'next-router-segment-prefetch': 'x' }))
    ).toBe('https://site.example/community?_rsc=aaa');
  });

  it('folds the referring page away with the hash', () => {
    // The router sends `next-url` on every navigation, so keeping it would make
    // each referrer its own entry. It only changes the payload for an
    // interception route, and this app has none — the condition is recorded in
    // `cacheKeyFor`.
    expect(routing.cacheKeyFor(rsc('/community/x?_rsc=aaa', { 'next-url': '/community' }))).toBe(
      routing.cacheKeyFor(rsc('/community/x?_rsc=bbb', { 'next-url': '/rates' }))
    );
  });

  it('leaves every non-RSC GET on its own URL', () => {
    expect(routing.cacheKeyFor(rsc('/api/rates?page=2'))).toBe(
      'https://site.example/api/rates?page=2'
    );
    expect(routing.cacheKeyFor(rsc('/_next/static/chunk.js'))).toBe(
      'https://site.example/_next/static/chunk.js'
    );
  });

  it('normalises a live _next/data payload and leaves a prefetch alone', () => {
    expect(routing.cacheKeyFor(rsc('/_next/data/build/rates.json?_rsc=aaa'))).toBe(
      'https://site.example/_next/data/build/rates.json?_rsc=1'
    );
    expect(
      routing.cacheKeyFor(
        rsc('/_next/data/build/rates.json?_rsc=aaa', { 'next-router-prefetch': '1' })
      )
    ).toBe('https://site.example/_next/data/build/rates.json?_rsc=aaa');
  });
});

describe('shell prefix candidates (#490)', () => {
  it('walks a dynamic detail route up to the cached ancestor', () => {
    // `/community/<slug>` has no document of its own (ADR-0071), so the miss
    // falls back through the parent segment and then the homepage. The worker
    // refuses a candidate that is a per-viewer screen (`isPerViewerRoute`), so
    // `/community` never answers a post and `/u/...` borrows nothing (#1370).
    expect(routing.shellPrefixCandidates('/community/foo')).toEqual(['/community', '/']);
    expect(routing.shellPrefixCandidates('/quran/7')).toEqual(['/quran', '/']);
    expect(routing.shellPrefixCandidates('/verify/ABC-123')).toEqual(['/verify', '/']);
    // `/u` is a segment with no page, so `/` is the only ancestor a device could
    // hold — and the worker does not offer it to a profile or a follow list.
    expect(routing.shellPrefixCandidates('/u/someone')).toEqual(['/u', '/']);
  });

  it('keeps the whole ancestor chain, longest first', () => {
    expect(routing.shellPrefixCandidates('/a/b/c')).toEqual(['/a/b', '/a', '/']);
    // Trailing slashes and repeated separators are the same path.
    expect(routing.shellPrefixCandidates('/a/b/')).toEqual(['/a', '/']);
    expect(routing.shellPrefixCandidates('//a//b')).toEqual(['/a', '/']);
  });

  it('never offers the requested path itself, or a non-path', () => {
    // An exact entry is a cache hit, not a prefix serve.
    expect(routing.shellPrefixCandidates('/')).toEqual([]);
    expect(routing.shellPrefixCandidates('/rates')).toEqual(['/']);
    expect(routing.shellPrefixCandidates('')).toEqual([]);
    expect(routing.shellPrefixCandidates('community')).toEqual([]);
    expect(routing.shellPrefixCandidates(undefined)).toEqual([]);
  });
});
