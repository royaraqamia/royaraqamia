import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  (globalThis as { __NATIVE_SITE_ORIGIN__?: string }).__NATIVE_SITE_ORIGIN__ =
    'https://royaraqamia.com';
});

import { Link, hrefOf } from '../next-link';

describe('hrefOf', () => {
  it('keeps a string href as it is', () => {
    expect(hrefOf('/pricing')).toBe('/pricing');
  });

  it('builds an href from the object form', () => {
    expect(hrefOf({ pathname: '/news', query: { q: 'سوق', date: null }, hash: '#top' })).toBe(
      '/news?q=%D8%B3%D9%88%D9%82#top'
    );
  });
});

describe('Link', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    vi.spyOn(window.history, 'pushState');
    vi.spyOn(window.history, 'replaceState');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps a real anchor so the address can be copied', () => {
    render(<Link href="/pricing">الأسعار</Link>);
    expect(screen.getByText('الأسعار').closest('a')).toHaveAttribute('href', '/pricing');
  });

  it('rewrites this document’s query instead of navigating', () => {
    render(<Link href="/?q=athkar">بحث</Link>);
    fireEvent.click(screen.getByText('بحث'));

    expect(window.history.pushState).toHaveBeenCalledWith(
      expect.objectContaining({ __royIndex: 1 }),
      '',
      '/?q=athkar'
    );
    expect(window.location.search).toBe('?q=athkar');
  });

  it('replaces when the call site asks for it', () => {
    render(
      <Link href="/?category=markets" replace>
        الأسواق
      </Link>
    );
    fireEvent.click(screen.getByText('الأسواق'));

    expect(window.history.replaceState).toHaveBeenCalledWith(
      expect.objectContaining({ __royIndex: 0 }),
      '',
      '/?category=markets'
    );
    expect(window.history.pushState).not.toHaveBeenCalled();
  });

  it('leaves a modified click to the browser', () => {
    render(<Link href="/?q=athkar">بحث</Link>);
    fireEvent.click(screen.getByText('بحث'), { metaKey: true });

    expect(window.history.pushState).not.toHaveBeenCalled();
  });

  it('leaves a link that names another tab to the browser', () => {
    render(
      <Link href="/pricing" target="_blank">
        الأسعار
      </Link>
    );
    fireEvent.click(screen.getByText('الأسعار'));

    expect(window.history.pushState).not.toHaveBeenCalled();
  });
});
