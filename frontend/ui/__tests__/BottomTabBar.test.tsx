import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const { mockPathname, mockConversations } = vi.hoisted(() => ({
  mockPathname: vi.fn(() => '/'),
  mockConversations: vi.fn(() => 0),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname() as string,
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: null }),
}));

vi.mock('@/frontend/state/chats/use-chat-unread-count', () => ({
  useChatUnreadConversations: () => mockConversations(),
}));

import { BottomTabBar } from '../navbar/BottomTabBar';

describe('BottomTabBar', () => {
  beforeEach(() => {
    mockPathname.mockReturnValue('/');
    mockConversations.mockReturnValue(0);
  });

  it('renders the four destinations', () => {
    render(<BottomTabBar />);
    expect(screen.getByRole('link', { name: 'الرَّئيسيَّة' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'المحادثات' })).toHaveAttribute('href', '/chats');
    expect(screen.getByRole('link', { name: 'المجتمع' })).toHaveAttribute('href', '/community');
    expect(screen.getByRole('link', { name: 'حسابي' })).toHaveAttribute('href', '/account');
  });

  it('marks the active tab', () => {
    mockPathname.mockReturnValue('/community');
    render(<BottomTabBar />);
    expect(screen.getByRole('link', { name: 'المجتمع' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'حسابي' })).not.toHaveAttribute('aria-current');
  });

  it('lights Chats on the list, and not on a thread', () => {
    mockPathname.mockReturnValue('/chats');
    const { unmount } = render(<BottomTabBar />);
    expect(screen.getByRole('link', { name: 'المحادثات' })).toHaveAttribute('aria-current', 'page');
    unmount();

    mockPathname.mockReturnValue('/chats/abc');
    render(<BottomTabBar />);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('badges Chats with the conversation count, not a message sum', () => {
    mockConversations.mockReturnValue(4);
    render(<BottomTabBar />);
    expect(screen.getByRole('link', { name: /المحادثات/ })).toHaveTextContent('4');
    expect(screen.getByRole('link', { name: /المجتمع/ })).not.toHaveTextContent('4');
  });

  it('caps a long conversation count at 99+ while keeping the full count for readers', () => {
    mockConversations.mockReturnValue(120);
    render(<BottomTabBar />);
    const chats = screen.getByRole('link', { name: /المحادثات/ });
    expect(chats.querySelector('[data-unread-badge]')).toHaveTextContent('99+');
    expect(chats.querySelector('.sr-only')).toHaveTextContent('120');
  });

  it('keeps Home lit inside an app the homepage opened', () => {
    mockPathname.mockReturnValue('/quran');
    render(<BottomTabBar />);
    expect(screen.getByRole('link', { name: 'الرَّئيسيَّة' })).toHaveAttribute('aria-current', 'page');
  });

  it('renders nothing on a secondary page', () => {
    mockPathname.mockReturnValue('/community/some-post');
    render(<BottomTabBar />);
    expect(screen.queryByRole('navigation', { name: 'التَّنقُّل السُّفليّ' })).not.toBeInTheDocument();
  });

  it.each(['/auth/login', '/account/blocked', '/admin', '/quran/2'])(
    'stays out of the way on %s',
    (pathname) => {
      mockPathname.mockReturnValue(pathname);
      render(<BottomTabBar />);
      expect(screen.queryByRole('link', { name: 'الرَّئيسيَّة' })).not.toBeInTheDocument();
    }
  );
});
