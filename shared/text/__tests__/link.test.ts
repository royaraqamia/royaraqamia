import { describe, expect, it } from 'vitest';

import { classifyLink, isSupportedDeepLink } from '@/shared/text/linkify';

const OWN = 'https://royaraqamia.com';

/** The link guard runs before any router or WebView can see an address. */
describe('classifyLink', () => {
  it('keeps relative paths, hashes and same-origin URLs in the document', () => {
    for (const href of [
      '/chats',
      './a',
      '#ayah-1',
      '?q=1',
      `${OWN}/chats`,
      'https://royaraqamia.com:443/chats',
    ]) {
      expect(classifyLink(href, OWN), href).toBe('internal');
    }
  });

  it('names another http(s) origin external, even when it looks like ours', () => {
    for (const href of [
      'https://example.com/a',
      'http://royaraqamia.com.evil.example/a',
      'https://royaraqamia.com@evil.example/a',
      '//evil.example/a',
    ]) {
      expect(classifyLink(href, OWN), href).toBe('external');
    }
  });

  it('names an address with another scheme a deep link', () => {
    for (const href of ['mailto:sara@example.com', 'tel:+1234', 'royar://auth/callback']) {
      expect(classifyLink(href, OWN), href).toBe('deep');
    }
  });

  it('compares an absolute URL against the origin it is given', () => {
    expect(classifyLink('https://example.com/a', 'https://example.com')).toBe('internal');
  });
});

describe('isSupportedDeepLink', () => {
  it('allows only schemes another app can answer', () => {
    expect(isSupportedDeepLink('mailto:sara@example.com')).toBe(true);
    expect(isSupportedDeepLink('tel:+1234')).toBe(true);
    expect(isSupportedDeepLink('royar://auth/callback')).toBe(true);
  });

  it('refuses schemes that would run in our own document', () => {
    expect(isSupportedDeepLink('javascript:alert(1)')).toBe(false);
    expect(isSupportedDeepLink('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSupportedDeepLink('https://example.com')).toBe(false);
  });
});
