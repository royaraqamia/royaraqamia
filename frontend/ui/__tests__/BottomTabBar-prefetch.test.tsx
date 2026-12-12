import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { session, nav, warmAccountUsage, warmHandle } = vi.hoisted(() => ({
  session: { user: null as { id: string } | null },
  nav: { pathname: '/' },
  warmAccountUsage: vi.fn(),
  warmHandle: { abort: vi.fn(), settled: Promise.resolve() },
}));

vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => session,
}));

vi.mock('@/frontend/state/chats/use-chat-unread-count', () => ({
  useChatUnreadConversations: () => 0,
}));

// The real warm loads the read module on the gesture; jsdom cannot fetch the
// rows, so the seam is stubbed and the call is what the test asserts.
vi.mock('@/frontend/state/plans/warm-account-usage', () => ({
  warmAccountUsage: (userId: string) => {
    warmAccountUsage(userId);
    return warmHandle;
  },
}));

// The real link hands `prefetch` to the router, which jsdom does not run. The
// stub keeps the prop visible: `default` would mean the browser's own prefetch.
vi.mock('next/link', () => ({
  default: ({
    prefetch,
    children,
    ...rest
  }: { prefetch?: boolean; children?: React.ReactNode } & React.ComponentProps<'a'>) => (
    <a {...rest} data-prefetch={prefetch === undefined ? 'default' : String(prefetch)}>
      {children}
    </a>
  ),
}));

import { BottomTabBar } from '../navbar/BottomTabBar';

/**
 * One prefetch policy for the four slots (#2174): a slot asks for its
 * destination on intent and never in the viewport, so a screen the member is
 * reading pays nothing for a tab they have not reached for.
 */
describe('BottomTabBar prefetch policy (#2174)', () => {
  beforeEach(() => {
    session.user = null;
    nav.pathname = '/';
    warmAccountUsage.mockClear();
  });

  const link = (name: string) => screen.getByRole('link', { name: new RegExp(name) });

  it('prefetches no destination before the member shows intent', () => {
    render(<BottomTabBar />);

    for (const name of ['الرَّئيسيَّة', 'المحادثات', 'المجتمع', 'حسابي']) {
      expect(link(name)).toHaveAttribute('data-prefetch', 'false');
    }
  });

  it('asks for the destination on pointer enter, the way the tap is about to', () => {
    render(<BottomTabBar />);

    fireEvent.pointerEnter(link('المجتمع'));

    expect(link('المجتمع')).toHaveAttribute('data-prefetch', 'true');
    expect(link('حسابي')).toHaveAttribute('data-prefetch', 'false');
  });

  it('asks for it on keyboard focus too', () => {
    render(<BottomTabBar />);

    fireEvent.focus(link('حسابي'));

    expect(link('حسابي')).toHaveAttribute('data-prefetch', 'true');
  });

  it('keeps the same policy for a signed-in member', () => {
    session.user = { id: 'member-1' };
    render(<BottomTabBar />);

    expect(link('حسابي')).toHaveAttribute('data-prefetch', 'false');
  });
});

/**
 * The data half of the same gesture (#2400): the route prefetch fills the shell,
 * the warm fills the read, and a guest — who has no read to authorize — never
 * starts one.
 */
describe('BottomTabBar warm policy (#2400)', () => {
  beforeEach(() => {
    session.user = null;
    nav.pathname = '/';
    warmAccountUsage.mockClear();
    warmHandle.abort.mockClear();
  });

  const link = (name: string) => screen.getByRole('link', { name: new RegExp(name) });

  it('warms the account read on intent for a signed-in member', async () => {
    session.user = { id: 'member-1' };
    render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));

    await waitFor(() => expect(warmAccountUsage).toHaveBeenCalledWith('member-1'));
    expect(warmAccountUsage).toHaveBeenCalledTimes(1);
  });

  it('starts no read for a guest', async () => {
    render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));
    fireEvent.focus(link('حسابي'));
    fireEvent.pointerDown(link('حسابي'));

    await Promise.resolve();
    expect(warmAccountUsage).not.toHaveBeenCalled();
  });

  it('does not warm the tab whose screen is already mounted', async () => {
    session.user = { id: 'member-1' };
    nav.pathname = '/account';
    render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));

    await Promise.resolve();
    expect(warmAccountUsage).not.toHaveBeenCalled();
  });

  it('aborts a warm the member navigated away from', async () => {
    session.user = { id: 'member-1' };
    const view = render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));
    await waitFor(() => expect(warmAccountUsage).toHaveBeenCalledTimes(1));

    nav.pathname = '/community';
    view.rerender(<BottomTabBar />);

    await waitFor(() => expect(warmHandle.abort).toHaveBeenCalledTimes(1));
  });
});
