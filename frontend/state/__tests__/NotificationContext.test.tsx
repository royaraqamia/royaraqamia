import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { NotificationProvider, useNotificationBadge } from '@/frontend/state/NotificationContext';
import type { PostgresChangeHandlers } from '@/frontend/transport/supabase/realtime';

const mocks = vi.hoisted(() => ({
  getUnreadCount: vi.fn(),
  subscribeToNotificationChanges: vi.fn(),
  toast: vi.fn(),
  handlers: null as PostgresChangeHandlers | null,
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: { id: 'u-1' }, isLoading: false, signOut: vi.fn() }),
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
});
