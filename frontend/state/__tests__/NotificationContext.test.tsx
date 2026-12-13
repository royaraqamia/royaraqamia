import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { NotificationProvider, useNotificationBadge } from '@/frontend/state/NotificationContext';
import { readBadgeCount, writeBadgeCount } from '@/frontend/shared/badge-counts-local';
import {
  clearPersistedIdentity,
  persistIdentity,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import type { PostgresChangeHandlers } from '@/frontend/transport/supabase/realtime';

const mocks = vi.hoisted(() => ({
  getUnreadCount: vi.fn(),
  subscribeToNotificationChanges: vi.fn(),
  toast: vi.fn(),
  handlers: null as PostgresChangeHandlers | null,
  session: {
    user: { id: 'u-1' } as { id: string } | null,
    isLoading: false,
  },
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ ...mocks.session, signOut: vi.fn() }),
}));

vi.mock('@/frontend/api/notifications', () => ({
  getUnreadCount: mocks.getUnreadCount,
  subscribeToNotificationChanges: mocks.subscribeToNotificationChanges,
}));

vi.mock('sonner', () => ({ toast: mocks.toast }));

const makeNotif = (id: string, isRead = false) => ({
  id,
  user_id: 'u-1',
  type: 'system_announcement' as const,
  title: `title-${id}`,
  body: null,
  metadata: {},
  is_read: isRead,
  created_at: '2026-08-02T08:00:00.000Z',
  read_at: null,
});

function mountBadge() {
  return renderHook(() => useNotificationBadge(), {
    wrapper: ({ children }) => <NotificationProvider>{children}</NotificationProvider>,
  });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  mocks.session = { user: { id: 'u-1' }, isLoading: false };
  mocks.handlers = null;
  mocks.subscribeToNotificationChanges.mockImplementation(
    (_userId: string, handlers: PostgresChangeHandlers) => {
      mocks.handlers = handlers;
      return () => {};
    }
  );
  mocks.getUnreadCount.mockResolvedValue(2);
});

describe('NotificationProvider badge', () => {
  it('reads the unread count once for the shell', async () => {
    const { result } = mountBadge();

    await waitFor(() => expect(result.current.unreadCount).toBe(2));
    expect(mocks.getUnreadCount).toHaveBeenCalledTimes(1);
  });

  it('reads the count again after a Realtime change', async () => {
    const { result } = mountBadge();
    await waitFor(() => expect(result.current.unreadCount).toBe(2));

    mocks.getUnreadCount.mockResolvedValue(3);
    await act(async () => {
      await mocks.handlers?.onInsert({
        new: makeNotif('n-3'),
        old: {},
        eventType: 'INSERT',
        schema: 'public',
        table: 'notifications',
      } as never);
    });

    await waitFor(() => expect(result.current.unreadCount).toBe(3), { timeout: 1_500 });
  });

  it('never lets an optimistic correction go below zero', async () => {
    const { result } = mountBadge();
    await waitFor(() => expect(result.current.unreadCount).toBe(2));

    act(() => result.current.setUnreadCount((current) => current - 5));

    expect(result.current.unreadCount).toBe(0);
  });

  it('paints the stored number before the session answers (#2404)', () => {
    mocks.session = { user: null, isLoading: true };
    persistIdentity(userIdentity('u-1'));
    writeBadgeCount('u-1', 'notifications', 4);
    mocks.getUnreadCount.mockReturnValue(new Promise<never>(() => {}));

    const { result } = mountBadge();

    expect(result.current.unreadCount).toBe(4);
    expect(mocks.getUnreadCount).not.toHaveBeenCalled();
  });

  it('settles the server’s count over the stored one and records it', async () => {
    writeBadgeCount('u-1', 'notifications', 4);

    const { result } = mountBadge();

    await waitFor(() => expect(result.current.unreadCount).toBe(2));
    expect(readBadgeCount('u-1', 'notifications')).toBe(2);
  });

  it('does not paint a signed-out device’s old number', () => {
    persistIdentity(userIdentity('u-1'));
    writeBadgeCount('u-1', 'notifications', 4);
    clearPersistedIdentity();
    mocks.session = { user: null, isLoading: false };

    const { result } = mountBadge();

    expect(result.current.unreadCount).toBe(0);
  });
});
