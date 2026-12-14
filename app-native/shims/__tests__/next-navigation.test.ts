import { describe, expect, it, vi } from 'vitest';

// The build inlines this; the test names the same origin before the module
// reads it (`vi.hoisted` runs before the imports).
vi.hoisted(() => {
  (globalThis as { __NATIVE_SITE_ORIGIN__?: string }).__NATIVE_SITE_ORIGIN__ =
    'https://royaraqamia.com';
});

import { targetOf } from '../next-navigation';

const HERE = { origin: 'https://localhost', pathname: '/' };
const INSTRUMENT = { origin: 'https://localhost', pathname: '/diagnostics' };

describe('targetOf', () => {
  it('rewrites the query of this document and keeps the path', () => {
    expect(targetOf('/?q=coins&category=markets', HERE)).toEqual({
      kind: 'local',
      url: '/?q=coins&category=markets',
    });
  });

  it('keeps the hash when it rewrites a query', () => {
    expect(targetOf('/?tafsir=5#ayah-3', HERE)).toEqual({
      kind: 'local',
      url: '/?tafsir=5#ayah-3',
    });
  });

  it('crosses to the live origin for a page the bundle does not hold', () => {
    expect(targetOf('/pricing', HERE)).toEqual({
      kind: 'cross',
      url: 'https://royaraqamia.com/pricing',
    });
  });

  it('crosses to the absolute URL an external link names', () => {
    expect(targetOf('https://example.com/x?y=1', HERE)).toEqual({
      kind: 'cross',
      url: 'https://example.com/x?y=1',
    });
  });

  it('crosses back to the live origin from the instrument’s own path', () => {
    expect(targetOf('/news?date=2026-12-14', INSTRUMENT)).toEqual({
      kind: 'cross',
      url: 'https://royaraqamia.com/news?date=2026-12-14',
    });
  });
});
