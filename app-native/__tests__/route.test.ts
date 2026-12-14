import { describe, expect, it, vi } from 'vitest';

import { adoptRoute, pathOfDocument, routeOfDocument, segmentOf } from '../route';

describe('pathOfDocument', () => {
  it('reads a document directory as the route the site serves', () => {
    expect(pathOfDocument('/news/index.html')).toBe('/news');
    expect(pathOfDocument('/quran/[surah]/index.html')).toBe('/quran/[surah]');
  });

  it('keeps the root as the root', () => {
    expect(pathOfDocument('/')).toBe('/');
    expect(pathOfDocument('/index.html')).toBe('/');
    expect(pathOfDocument('')).toBe('/');
  });

  it('does not strip a route that merely contains the word', () => {
    expect(pathOfDocument('/news/index.html5')).toBe('/news/index.html5');
  });
});

describe('routeOfDocument', () => {
  it('takes the route the shell names for a dynamic document', () => {
    expect(
      routeOfDocument('https://localhost/quran/[surah]/index.html?__route=%2Fquran%2F2')
    ).toEqual({ path: '/quran/2', search: '' });
  });

  it('keeps the document’s own query, without the route parameter', () => {
    expect(
      routeOfDocument(
        'https://localhost/news/index.html?__route=%2Fnews&date=2026-12-14&category=tech'
      )
    ).toEqual({ path: '/news', search: '?date=2026-12-14&category=tech' });
  });

  it('reads a static document from its own directory when no parameter names one', () => {
    expect(routeOfDocument('https://localhost/cards/index.html')).toEqual({
      path: '/cards',
      search: '',
    });
  });

  it('refuses a parameter that is a URL rather than a path', () => {
    expect(
      routeOfDocument('https://localhost/news/index.html?__route=https%3A%2F%2Fevil.test')
    ).toEqual({ path: '/news', search: '' });
    expect(routeOfDocument('https://localhost/news/index.html?__route=%2F%2Fevil.test')).toEqual({
      path: '/news',
      search: '',
    });
  });

  it('reads the door as the door', () => {
    expect(routeOfDocument('https://localhost/index.html')).toEqual({ path: '/', search: '' });
  });
});

describe('adoptRoute', () => {
  it('rewrites the address to the route the document answers', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    adoptRoute({
      href: 'https://localhost/cards/[deckId]/review/index.html?__route=%2Fcards%2Fabc%2Freview',
      pathname: '/cards/[deckId]/review/index.html',
      search: '?__route=%2Fcards%2Fabc%2Freview',
    } as Location);

    expect(replaceState).toHaveBeenCalledWith(window.history.state, '', '/cards/abc/review');
    replaceState.mockRestore();
  });

  it('leaves an address that already names the route alone', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    adoptRoute({
      href: 'https://localhost/',
      pathname: '/',
      search: '',
    } as Location);

    expect(replaceState).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });
});

describe('segmentOf', () => {
  it('reads one segment between a prefix and a suffix', () => {
    expect(segmentOf('/cards/abc/review', '/cards/', '/review')).toBe('abc');
    expect(segmentOf('/quran/2', '/quran/')).toBe('2');
  });

  it('refuses a path that is not the shape the document expects', () => {
    expect(segmentOf('/cards/abc', '/cards/', '/review')).toBeNull();
    expect(segmentOf('/cards/abc/review/extra', '/cards/', '/review')).toBeNull();
    expect(segmentOf('/quran/', '/quran/')).toBeNull();
    expect(segmentOf('/quran/2/3', '/quran/')).toBeNull();
  });
});
