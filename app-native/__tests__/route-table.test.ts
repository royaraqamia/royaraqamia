import { describe, expect, it } from 'vitest';

import manifest from '../routes.json';
import {
  bundleUrlFor,
  documentFor,
  localUrlFor,
  matchBundledRoute,
  matchBundledRouteWithParams,
} from '../route-table';

const ORIGIN = 'https://localhost';

describe('matchBundledRoute', () => {
  it('matches an exact pattern', () => {
    expect(matchBundledRoute('/news')?.pattern).toBe('/news');
    expect(matchBundledRoute('/')?.pattern).toBe('/');
  });

  it('matches a dynamic pattern by its shape', () => {
    expect(matchBundledRoute('/quran/2')?.pattern).toBe('/quran/[surah]');
    expect(matchBundledRoute('/quran/page/604')?.pattern).toBe('/quran/page/[page]');
    expect(matchBundledRoute('/cards/abc/review')?.pattern).toBe('/cards/[deckId]/review');
    expect(matchBundledRoute('/cards/abc')?.pattern).toBe('/cards/[deckId]');
  });

  it('does not match a remote path or a deeper one', () => {
    expect(matchBundledRoute('/admin/users')).toBeNull();
    expect(matchBundledRoute('/quran/2/3')).toBeNull();
    expect(matchBundledRoute('/cards/abc/review/again')).toBeNull();
  });

  it('does not match a document or asset address as a dynamic route', () => {
    expect(matchBundledRoute('/chats/index.html')).toBeNull();
    expect(matchBundledRoute('/community/index.html')).toBeNull();
    expect(matchBundledRoute('/quran/index.html')).toBeNull();
    expect(matchBundledRoute('/cards/index.html')).toBeNull();
    expect(matchBundledRoute('/mcp/apps/index.html')).toBeNull();
  });
});

describe('bundleUrlFor', () => {
  it('opens a static route at its own document', () => {
    expect(bundleUrlFor('/news', ORIGIN)).toBe(`${ORIGIN}/index.html?__route=%2Fnews`);
    expect(bundleUrlFor('/news', ORIGIN, '?date=2026-12-14')).toBe(
      `${ORIGIN}/index.html?__route=%2Fnews&date=2026-12-14`
    );
  });

  it('hands a dynamic document the route it cannot read from its directory', () => {
    expect(bundleUrlFor('/quran/2', ORIGIN)).toBe(`${ORIGIN}/index.html?__route=%2Fquran%2F2`);
    expect(bundleUrlFor('/cards/abc/review', ORIGIN, '?step=2')).toBe(
      `${ORIGIN}/index.html?__route=%2Fcards%2Fabc%2Freview&step=2`
    );
  });

  it('opens a tab on the door, at the address the site’s redirect writes', () => {
    expect(bundleUrlFor('/linksnap', ORIGIN)).toBe(`${ORIGIN}/index.html?tab=%2Flinksnap`);
    expect(localUrlFor('/linksnap', '')).toBe('/?tab=%2Flinksnap');
  });

  it('gives every page its clean site path for in-app navigation', () => {
    expect(localUrlFor('/news', '?date=2026-12-14')).toBe('/news?date=2026-12-14');
    expect(localUrlFor('/quran/2', '')).toBe('/quran/2');
    expect(localUrlFor('/admin', '')).toBeNull();
  });

  it('extracts dynamic params from a matched path', () => {
    expect(matchBundledRouteWithParams('/quran/2')?.params).toEqual({ surah: '2' });
    expect(matchBundledRouteWithParams('/u/sara/followers')?.params).toEqual({ username: 'sara' });
  });

  it('opens the door itself at the root document', () => {
    expect(bundleUrlFor('/', ORIGIN)).toBe(`${ORIGIN}/index.html`);
    expect(bundleUrlFor('/', ORIGIN, '?tab=/quran')).toBe(`${ORIGIN}/index.html?tab=/quran`);
  });

  it('answers null for a path the bundle does not hold', () => {
    expect(bundleUrlFor('/admin', ORIGIN)).toBeNull();
  });

  it('does not remap a document address through a sibling dynamic route', () => {
    expect(bundleUrlFor('/chats/index.html', ORIGIN)).toBeNull();
    expect(bundleUrlFor('/community/index.html', ORIGIN)).toBeNull();
    expect(bundleUrlFor('/mcp/apps/index.html', ORIGIN)).toBeNull();
  });
});

describe('the phase 3 documents', () => {
  const phase = [
    '/news',
    '/rates',
    '/scan',
    '/quran',
    '/quran/[surah]',
    '/quran/page/[page]',
    '/athkar',
    '/athkar/evening',
    '/habitflow',
    '/spendtrack',
    '/notes',
    '/cards',
    '/cards/[deckId]',
    '/cards/[deckId]/review',
    '/calculator',
  ];

  it('each name a document in the manifest', () => {
    for (const pattern of phase) {
      const route = matchBundledRoute(pattern.replace(/\[[^\]]+\]/g, 'sample'));
      expect(route?.pattern, pattern).toBe(pattern);
      expect(documentFor(route!), pattern).not.toBeNull();
    }
  });

  it('one shell document answers every bundled pattern', () => {
    const paths = manifest.documents.map((document) => document.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain('/');
  });
});

describe('the phase 4 documents', () => {
  const phase = [
    '/notifications',
    '/chats',
    '/chats/[id]',
    '/chats/new',
    '/chats/start',
    '/community',
    '/community/following',
    '/community/[slug]',
    '/u/[username]',
    '/u/[username]/followers',
    '/u/[username]/following',
  ];

  it('each name a document in the manifest', () => {
    for (const pattern of phase) {
      const route = matchBundledRoute(pattern.replace(/\[[^\]]+\]/g, 'sample'));
      expect(route?.pattern, pattern).toBe(pattern);
      expect(documentFor(route!), pattern).not.toBeNull();
    }
  });

  it('a dynamic member route opens its document with the real path', () => {
    expect(bundleUrlFor('/u/sara/followers', ORIGIN)).toBe(
      `${ORIGIN}/index.html?__route=%2Fu%2Fsara%2Ffollowers`
    );
  });
});

describe('the phase 5 documents', () => {
  const phase = [
    '/account',
    '/account/blocked',
    '/account/faq',
    '/account/plan',
    '/account/links',
    '/account/news',
    '/account/memory',
    '/assistant',
    '/mcp/apps',
    '/mcp/apps/[id]',
    '/mcp/guide',
    '/pricing',
    '/pricing/subscribe',
  ];

  it('each name a document in the manifest', () => {
    for (const pattern of phase) {
      const route = matchBundledRoute(pattern.replace(/\[[^\]]+\]/g, 'sample'));
      expect(route?.pattern, pattern).toBe(pattern);
      expect(documentFor(route!), pattern).not.toBeNull();
    }
  });

  it('opens a connection detail with the real path', () => {
    expect(bundleUrlFor('/mcp/apps/abc', ORIGIN)).toBe(
      `${ORIGIN}/index.html?__route=%2Fmcp%2Fapps%2Fabc`
    );
  });

  it('keeps the Assistant’s memory link in the bundle', () => {
    expect(bundleUrlFor('/account/memory', ORIGIN)).toBe(
      `${ORIGIN}/index.html?__route=%2Faccount%2Fmemory`
    );
    expect(documentFor(matchBundledRoute('/account/memory')!)?.entry).toBe('shell');
  });

  it('keeps the removed submissions row out of the diagnostics route matrix', () => {
    const paths = manifest.documents.map((document) => document.path);
    expect(paths).not.toContain('/account/submissions');
    expect(manifest.bundled.map((route) => route.pattern)).not.toContain('/account/submissions');
  });
});

describe('the phase 8 documents', () => {
  const phase = ['/cards/shared/[token]', '/linksnap/unlock/[code]', '/verify/[code]'];

  it('each name a document in the manifest', () => {
    for (const pattern of phase) {
      const route = matchBundledRoute(pattern.replace(/\[[^\]]+\]/g, 'sample'));
      expect(route?.pattern, pattern).toBe(pattern);
      expect(documentFor(route!), pattern).not.toBeNull();
    }
  });

  it('opens every link-reached route with the real path', () => {
    expect(bundleUrlFor('/cards/shared/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ORIGIN)).toBe(
      `${ORIGIN}/index.html?__route=%2Fcards%2Fshared%2Faaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`
    );
    expect(bundleUrlFor('/linksnap/unlock/secret', ORIGIN)).toBe(
      `${ORIGIN}/index.html?__route=%2Flinksnap%2Funlock%2Fsecret`
    );
    expect(bundleUrlFor('/verify/COMP-2026-A1B2C3D4', ORIGIN)).toBe(
      `${ORIGIN}/index.html?__route=%2Fverify%2FCOMP-2026-A1B2C3D4`
    );
  });
});
