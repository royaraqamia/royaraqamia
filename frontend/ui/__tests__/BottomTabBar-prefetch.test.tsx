import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { session } = vi.hoisted(() => ({
  session: { user: null as { id: string } | null },
}));

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => session,
}));

vi.mock('@/frontend/state/chats/use-chat-unread-count', () => ({
  useChatUnreadConversations: () => 0,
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
