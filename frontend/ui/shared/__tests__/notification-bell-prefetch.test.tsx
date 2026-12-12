import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

vi.mock('@/frontend/state/NotificationContext', () => ({
  useNotificationBadge: () => ({ unreadCount: 0 }),
}));

// The real link hands `prefetch` to the router, which jsdom does not run. The
// stub keeps the prop visible so the test can assert when the route is asked for.
vi.mock('next/link', () => ({
  default: ({
    prefetch,
    children,
    ...rest
  }: { prefetch?: boolean; children?: React.ReactNode } & React.ComponentProps<'a'>) => (
    <a {...rest} data-prefetch={String(prefetch)}>
      {children}
    </a>
  ),
}));

import { NotificationBell } from '../notification-bell';

/**
 * The bell is chrome on every screen, so its default prefetch fetched the
 * notification centre's client graph on pages no one was reading (#2174).
 */
describe('NotificationBell prefetch (#2174)', () => {
  it('does not prefetch the notification centre until the member shows intent', () => {
    render(<NotificationBell />);

    expect(screen.getByRole('link')).toHaveAttribute('data-prefetch', 'false');
  });

  it('prefetches on pointer enter, the way the tap is about to ask for it', () => {
    render(<NotificationBell />);

    fireEvent.pointerEnter(screen.getByRole('link'));

    expect(screen.getByRole('link')).toHaveAttribute('data-prefetch', 'true');
  });

  it('prefetches on keyboard focus', () => {
    render(<NotificationBell />);

    fireEvent.focus(screen.getByRole('link'));

    expect(screen.getByRole('link')).toHaveAttribute('data-prefetch', 'true');
  });
});
