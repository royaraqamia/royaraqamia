import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const { nav } = vi.hoisted(() => ({ nav: { pathname: '/' } }));

vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

import {
  markTabReturn,
  readView,
  resetTabReturn,
  writeView,
} from '@/frontend/shared/view-return-local';
import { ViewReturn } from '../navbar/ViewReturn';

/**
 * A tab's page returns to where it was left (#2401, ADR-0270): the offset is a
 * device record, read only on a return the app itself announced.
 */
describe('ViewReturn', () => {
  let scrollY = 0;
  let scrollTo: ReturnType<typeof vi.fn>;

  const arrive = (pathname: string) => {
    nav.pathname = pathname;
    window.history.replaceState({}, '', pathname);
  };

  beforeEach(() => {
    nav.pathname = '/';
    resetTabReturn();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');

    scrollY = 0;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    scrollTo = vi.fn((_x: number, y: number) => {
      scrollY = y;
    });
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: scrollTo });

    // One frame, synchronously: the loop settles on the frame it is given.
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts a cold visit at the top, whatever was recorded', () => {
    writeView('/chats', 812);
    arrive('/chats');

    render(<ViewReturn />);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('restores the offset on a return the bar announced', () => {
    writeView('/chats', 812);
    markTabReturn('/chats');
    arrive('/chats');

    render(<ViewReturn />);

    expect(scrollTo).toHaveBeenCalledWith(0, 812);
  });

  it('restores on a traversal inside the app, which is how most tab returns arrive', () => {
    writeView('/chats', 812);
    const view = render(<ViewReturn />);

    arrive('/chats');
    window.dispatchEvent(new PopStateEvent('popstate'));
    view.rerender(<ViewReturn />);

    expect(scrollTo).toHaveBeenCalledWith(0, 812);
  });

  it('ignores a note that names another destination', () => {
    writeView('/chats', 812);
    markTabReturn('/account');
    arrive('/chats');

    render(<ViewReturn />);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not restore a page that was barely scrolled', () => {
    writeView('/chats', 8);
    markTabReturn('/chats');
    arrive('/chats');

    render(<ViewReturn />);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('records the offset while the page is scrolled', () => {
    vi.useFakeTimers();
    arrive('/chats');
    render(<ViewReturn />);

    scrollY = 640;
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(300);

    expect(readView('/chats')).toBe(640);
  });

  it('records the offset when the document is hidden instead of navigated away', () => {
    arrive('/account');
    render(<ViewReturn />);
    scrollY = 300;

    window.dispatchEvent(new Event('pagehide'));

    expect(readView('/account')).toBe(300);
  });

  it('restores nothing on a route that is not a tab', () => {
    writeView('/chats/abc', 400);
    markTabReturn('/chats/abc');
    arrive('/chats/abc');

    render(<ViewReturn />);

    expect(scrollTo).not.toHaveBeenCalled();
  });
});
