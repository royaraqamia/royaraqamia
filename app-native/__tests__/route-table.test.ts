import { describe, expect, it } from 'vitest';

import manifest from '../routes.json';
import { bundleUrlFor, documentFor, matchBundledRoute } from '../route-table';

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
});

describe('bundleUrlFor', () => {
  it('opens a static route at its own document', () => {
    expect(bundleUrlFor('/news', ORIGIN)).toBe(`${ORIGIN}/news/index.html`);
    expect(bundleUrlFor('/news', ORIGIN, '?date=2026-12-14')).toBe(
      `${ORIGIN}/news/index.html?date=2026-12-14`
    );
  });

  it('hands a dynamic document the route it cannot read from its directory', () => {
    expect(bundleUrlFor('/quran/2', ORIGIN)).toBe(
      `${ORIGIN}/quran/[surah]/index.html?__route=%2Fquran%2F2`
    );
    expect(bundleUrlFor('/cards/abc/review', ORIGIN, '?step=2')).toBe(
      `${ORIGIN}/cards/[deckId]/review/index.html?__route=%2Fcards%2Fabc%2Freview&step=2`
    );
  });

  it('opens a tab on the door, at the address the site’s redirect writes', () => {
    expect(bundleUrlFor('/linksnap', ORIGIN)).toBe(`${ORIGIN}/index.html?tab=%2Flinksnap`);
  });

  it('opens the door itself at the root document', () => {
    expect(bundleUrlFor('/', ORIGIN)).toBe(`${ORIGIN}/index.html`);
    expect(bundleUrlFor('/', ORIGIN, '?tab=/quran')).toBe(`${ORIGIN}/index.html?tab=/quran`);
  });

  it('answers null for a path the bundle does not hold or has not built yet', () => {
    expect(bundleUrlFor('/admin', ORIGIN)).toBeNull();
    // Bundled by the plan, but phase 8 has not built its document yet.
    expect(bundleUrlFor('/verify/abc', ORIGIN)).toBeNull();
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
  ];

  it('each name a document in the manifest', () => {
    for (const pattern of phase) {
      const route = matchBundledRoute(pattern.replace(/\[[^\]]+\]/g, 'sample'));
      expect(route?.pattern, pattern).toBe(pattern);
      expect(documentFor(route!), pattern).not.toBeNull();
    }
  });

  it('the manifest names exactly one document per bundled pattern', () => {
    const paths = manifest.documents.map((document) => document.path);
    expect(new Set(paths).size).toBe(paths.length);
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
      `${ORIGIN}/u/[username]/followers/index.html?__route=%2Fu%2Fsara%2Ffollowers`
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
      `${ORIGIN}/mcp/apps/[id]/index.html?__route=%2Fmcp%2Fapps%2Fabc`
    );
  });

  it('keeps the removed submissions row out of the diagnostics route matrix', () => {
    const paths = manifest.documents.map((document) => document.path);
    expect(paths).not.toContain('/account/submissions');
    expect(manifest.bundled.map((route) => route.pattern)).not.toContain('/account/submissions');
  });
});
