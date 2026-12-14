import { describe, expect, it } from 'vitest';

import { injectNativeCsp, nativeCsp, nativeDocumentBase } from '../../app-native/native-csp';

describe('the bundled document CSP (#2508)', () => {
  it('names both the bundle origin and the live site in connect-src', () => {
    const policy = nativeCsp('https://site.test');
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain('https://site.test');
    expect(policy).toContain('https://localhost');
    expect(policy).toContain("default-src 'self'");
  });

  it('injects one meta tag before the rest of the head, and replaces it on rebuild', () => {
    const html = '<!doctype html><html><head><meta charset="utf-8" /></head><body></body></html>';
    const once = injectNativeCsp(html, nativeCsp('https://site.test'));
    expect(once.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    expect(once.indexOf('Content-Security-Policy')).toBeLessThan(once.indexOf('charset'));
    expect(once).toContain('content="default-src');

    const twice = injectNativeCsp(once, nativeCsp('https://other.test'));
    expect(twice.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    expect(twice).toContain('https://other.test');
  });

  it('addresses each document’s assets from its own directory (#2508)', () => {
    expect(nativeDocumentBase('/')).toBe('/');
    expect(nativeDocumentBase('/news')).toBe('/news/');
    expect(nativeDocumentBase('/quran/[surah]')).toBe('/quran/[surah]/');
  });
});
