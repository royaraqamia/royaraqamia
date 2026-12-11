import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  prefetch: vi.fn(),
  session: { user: { id: 'u-1' } as { id: string } | null, isLoading: false },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ prefetch: mocks.prefetch }) }));

vi.mock('@/frontend/state/session-provider', () => ({ useSession: () => mocks.session }));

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

import { ChatsNewFab } from '../chats-new-fab';

/** The Chats list's create door (ADR-0234's 2026-12-11 amendment). */
describe('ChatsNewFab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session = { user: { id: 'u-1' }, isLoading: false };
  });

  it('is a link to the picker, prefetched on intent only', () => {
    render(<ChatsNewFab />);

    const fab = screen.getByRole('link', { name: 'محادثة جديدة' });
    expect(fab).toHaveAttribute('href', '/chats/start');
    expect(fab).toHaveAttribute('data-prefetch', 'false');
    expect(mocks.prefetch).not.toHaveBeenCalled();

    fireEvent.pointerEnter(fab);
    expect(mocks.prefetch).toHaveBeenCalledWith('/chats/start');
  });

  it('is not drawn for a guest or while the session is unresolved', () => {
    mocks.session = { user: null, isLoading: true };
    const loading = render(<ChatsNewFab />);
    expect(screen.queryByRole('link')).toBeNull();
    loading.unmount();

    mocks.session = { user: null, isLoading: false };
    render(<ChatsNewFab />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
