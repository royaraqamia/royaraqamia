import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The build inlines this; the test names the same origin before the module
// reads it (`vi.hoisted` runs before the imports).
vi.hoisted(() => {
  (globalThis as { __NATIVE_SITE_ORIGIN__?: string }).__NATIVE_SITE_ORIGIN__ =
    'https://royaraqamia.com';
});

import { targetOf, useRouter } from '../next-navigation';

const HERE = { origin: 'https://localhost', pathname: '/' };
const INSTRUMENT = { origin: 'https://localhost', pathname: '/diagnostics' };

describe('useRouter', () => {
  it('keeps the same object across renders so effect dependencies stay still', () => {
    const { result, rerender } = renderHook(() => useRouter());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});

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
    expect(targetOf('/admin', HERE)).toEqual({
      kind: 'cross',
      url: 'https://royaraqamia.com/admin',
    });
  });

  it('opens an owned route’s document inside the bundle (#2505)', () => {
    expect(targetOf('/news?date=2026-12-14', HERE)).toEqual({
      kind: 'cross',
      url: 'https://localhost/news/index.html?date=2026-12-14',
    });
  });

  it('gives a dynamic document the route its directory cannot name', () => {
    expect(targetOf('/quran/2', HERE)).toEqual({
      kind: 'cross',
      url: 'https://localhost/quran/[surah]/index.html?__route=%2Fquran%2F2',
    });
  });

  it('opens a tab on the door that draws it', () => {
    expect(targetOf('/linksnap', HERE)).toEqual({
      kind: 'cross',
      url: 'https://localhost/index.html?tab=%2Flinksnap',
    });
  });

  it('crosses to the absolute URL an external link names', () => {
    expect(targetOf('https://example.com/x?y=1', HERE)).toEqual({
      kind: 'cross',
      url: 'https://example.com/x?y=1',
    });
  });

  it('keeps an unbuilt or remote route on the live origin from another document', () => {
    expect(targetOf('/admin', INSTRUMENT)).toEqual({
      kind: 'cross',
      url: 'https://royaraqamia.com/admin',
    });
  });

  it('opens a phase-4 document the bundle holds', () => {
    expect(targetOf('/community', INSTRUMENT)).toEqual({
      kind: 'cross',
      url: 'https://localhost/community/index.html',
    });
  });

  it('opens a phase-5 document the bundle holds', () => {
    expect(targetOf('/pricing', HERE)).toEqual({
      kind: 'cross',
      url: 'https://localhost/pricing/index.html',
    });
  });
});
