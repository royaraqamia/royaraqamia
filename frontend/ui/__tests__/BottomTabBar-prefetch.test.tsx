import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { session, nav, warmDestination, cancelDestinationWarms } = vi.hoisted(() => ({
  session: { user: null as { id: string } | null },
  nav: { pathname: '/' },
  warmDestination: vi.fn(),
  cancelDestinationWarms: vi.fn(),
}));

vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => session,
}));

vi.mock('@/frontend/state/chats/use-chat-unread-count', () => ({
  useChatUnreadConversations: () => 0,
}));

// The real module owns the policy and the reads; here the seam is stubbed and
// the bar's call is what the test asserts. The policy itself is covered by
// `frontend/state/navigation/__tests__/warm-destination.test.ts`.
vi.mock('@/frontend/state/navigation/warm-destination', () => ({
  warmDestination,
  cancelDestinationWarms,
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
import { consumeTabReturn, resetTabReturn } from '@/frontend/shared/view-return-local';

/**
 * One prefetch policy for the four slots (#2174): a slot asks for its
 * destination on intent and never in the viewport, so a screen the member is
 * reading pays nothing for a tab they have not reached for.
 */
describe('BottomTabBar prefetch policy (#2174)', () => {
  beforeEach(() => {
    session.user = null;
    nav.pathname = '/';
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
 * The data half of the same gesture (#2400): the bar hands the destination to
 * the warm module, never the read itself, and a screen already open is not
 * warmed for its own tab.
 */
describe('BottomTabBar warm policy (#2400)', () => {
  beforeEach(() => {
    session.user = null;
    nav.pathname = '/';
    warmDestination.mockClear();
    cancelDestinationWarms.mockClear();
  });

  const link = (name: string) => screen.getByRole('link', { name: new RegExp(name) });

  it('hands the destination and the session to the warm module', async () => {
    session.user = { id: 'member-1' };
    render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));

    await waitFor(() => expect(warmDestination).toHaveBeenCalledWith('/account', 'member-1'));
    expect(warmDestination).toHaveBeenCalledTimes(1);
  });

  it('hands a guest through too: the module is where the session gate lives', async () => {
    render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));

    await waitFor(() => expect(warmDestination).toHaveBeenCalledWith('/account', null));
  });

  it('does not warm the tab whose screen is already mounted', async () => {
    session.user = { id: 'member-1' };
    nav.pathname = '/account';
    render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));

    await Promise.resolve();
    expect(warmDestination).not.toHaveBeenCalled();
  });

  it('cancels every warm that is not the destination just reached', async () => {
    session.user = { id: 'member-1' };
    const view = render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));
    await waitFor(() => expect(warmDestination).toHaveBeenCalledTimes(1));

    nav.pathname = '/community';
    view.rerender(<BottomTabBar />);

    await waitFor(() => expect(cancelDestinationWarms).toHaveBeenCalledWith('/community'));
  });

  it('cancels the rest when the bar leaves the primary chrome', async () => {
    session.user = { id: 'member-1' };
    const view = render(<BottomTabBar />);

    fireEvent.pointerEnter(link('حسابي'));
    await waitFor(() => expect(warmDestination).toHaveBeenCalledTimes(1));

    view.unmount();

    await waitFor(() => expect(cancelDestinationWarms).toHaveBeenCalledWith());
  });

  it('loads the warm module only after a gesture', async () => {
    session.user = { id: 'member-1' };
    render(<BottomTabBar />);

    await Promise.resolve();
    expect(cancelDestinationWarms).not.toHaveBeenCalled();
  });
});

/**
 * The view return's note (#2401, ADR-0270): the bar is the one place that knows
 * an arrival is a tab return rather than a cold load, a link or a push.
 */
describe('BottomTabBar view return note (#2401)', () => {
  beforeEach(() => {
    session.user = null;
    nav.pathname = '/';
    resetTabReturn();
  });

  const slot = (name: string) => screen.getByRole('link', { name: new RegExp(name) });

  /** The stub link is a real anchor, and jsdom would navigate on the click. */
  const press = (name: string, init?: MouseEventInit) => {
    const link = slot(name);
    link.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link, init);
  };

  it('notes the pressed slot as a return', () => {
    render(<BottomTabBar />);

    press('المجتمع');

    expect(consumeTabReturn('/community')).toBe(true);
  });

  it('does not note the slot already on screen', () => {
    nav.pathname = '/community';
    render(<BottomTabBar />);

    press('المجتمع');

    expect(consumeTabReturn('/community')).toBe(false);
  });

  it('does not note a click that opens another tab or window', () => {
    render(<BottomTabBar />);

    press('حسابي', { ctrlKey: true });

    expect(consumeTabReturn('/account')).toBe(false);
  });
});
