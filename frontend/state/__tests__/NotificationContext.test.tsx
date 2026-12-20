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
    notificationsUnread: 2 as number | null,
    notificationsUnreadFor: 'u-1' as string | null,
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
  mocks.session = {
    user: { id: 'u-1' },
    isLoading: false,
    notificationsUnread: 2,
    notificationsUnreadFor: 'u-1',
  };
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
  it('takes the boot answer without opening the unread-count endpoint', async () => {
    const { result } = mountBadge();

    expect(result.current.unreadCount).toBe(2);
    await waitFor(() => expect(readBadgeCount('u-1', 'notifications')).toBe(2));
    expect(mocks.getUnreadCount).not.toHaveBeenCalled();
  });

  it('waits for the boot answer instead of reading the count on mount', async () => {
    persistIdentity(userIdentity('u-1'));
    writeBadgeCount('u-1', 'notifications', 4);
    mocks.session = {
      user: { id: 'u-1' },
      isLoading: true,
      notificationsUnread: null,
      notificationsUnreadFor: null,
    };

    const { result, rerender } = mountBadge();

    expect(result.current.unreadCount).toBe(4);
    expect(mocks.getUnreadCount).not.toHaveBeenCalled();

    mocks.session = {
      user: { id: 'u-1' },
      isLoading: false,
      notificationsUnread: 7,
      notificationsUnreadFor: 'u-1',
    };
    rerender();

    await waitFor(() => expect(result.current.unreadCount).toBe(7));
    expect(mocks.getUnreadCount).not.toHaveBeenCalled();
  });

  it('falls back to the endpoint when the boot carries no count', async () => {
    mocks.session = {
      user: { id: 'u-1' },
      isLoading: false,
      notificationsUnread: null,
      notificationsUnreadFor: 'u-1',
    };

    const { result } = mountBadge();

    await waitFor(() => expect(result.current.unreadCount).toBe(2));
    expect(mocks.getUnreadCount).toHaveBeenCalledTimes(1);
    expect(readBadgeCount('u-1', 'notifications')).toBe(2);
  });

  it('falls back to the endpoint when the boot answered before the provider mounted', async () => {
    mocks.session = {
      user: { id: 'u-1' },
      isLoading: false,
      notificationsUnread: null,
      notificationsUnreadFor: 'u-1',
    };
    mocks.getUnreadCount.mockResolvedValue(5);

    const { result } = mountBadge();

    await waitFor(() => expect(result.current.unreadCount).toBe(5));
    expect(mocks.getUnreadCount).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'insert',
      (handlers: PostgresChangeHandlers) =>
        handlers.onInsert({
          new: makeNotif('n-3'),
          old: {},
          eventType: 'INSERT',
          schema: 'public',
          table: 'notifications',
        } as never),
    ],
    [
      'update',
      (handlers: PostgresChangeHandlers) =>
        handlers.onUpdate({
          new: makeNotif('n-2'),
          old: {},
          eventType: 'UPDATE',
          schema: 'public',
          table: 'notifications',
        } as never),
    ],
    [
      'delete',
      (handlers: PostgresChangeHandlers) =>
        handlers.onDelete({
          new: {},
          old: { id: 'n-1' },
          eventType: 'DELETE',
          schema: 'public',
          table: 'notifications',
        } as never),
    ],
  ])('reads the count again only after a Realtime %s', async (_name, fire) => {
    const { result } = mountBadge();
    expect(result.current.unreadCount).toBe(2);
    expect(mocks.getUnreadCount).not.toHaveBeenCalled();

    mocks.getUnreadCount.mockResolvedValue(3);
    await act(async () => {
      await fire(mocks.handlers!);
    });

    await waitFor(() => expect(result.current.unreadCount).toBe(3), { timeout: 1_500 });
    expect(mocks.getUnreadCount).toHaveBeenCalledTimes(1);
  });

  it('never lets an optimistic correction go below zero', async () => {
    const { result } = mountBadge();
    expect(result.current.unreadCount).toBe(2);

    act(() => result.current.setUnreadCount((current) => current - 5));

    expect(result.current.unreadCount).toBe(0);
  });

  it('paints the stored number before the session answers (#2404)', () => {
    mocks.session = {
      user: null,
      isLoading: true,
      notificationsUnread: null,
      notificationsUnreadFor: null,
    };
    persistIdentity(userIdentity('u-1'));
    writeBadgeCount('u-1', 'notifications', 4);
    mocks.getUnreadCount.mockReturnValue(new Promise<never>(() => {}));

    const { result } = mountBadge();

    expect(result.current.unreadCount).toBe(4);
    expect(mocks.getUnreadCount).not.toHaveBeenCalled();
  });

  it('keeps the seeded number when the fallback read fails', async () => {
    persistIdentity(userIdentity('u-1'));
    writeBadgeCount('u-1', 'notifications', 4);
    mocks.session = {
      user: { id: 'u-1' },
      isLoading: false,
      notificationsUnread: null,
      notificationsUnreadFor: 'u-1',
    };
    mocks.getUnreadCount.mockRejectedValue(new Error('offline'));

    const { result } = mountBadge();

    await waitFor(() => expect(mocks.getUnreadCount).toHaveBeenCalledTimes(1));
    expect(result.current.unreadCount).toBe(4);
  });

  it('settles the boot count over the stored one and records it', async () => {
    writeBadgeCount('u-1', 'notifications', 4);

    const { result } = mountBadge();

    expect(result.current.unreadCount).toBe(2);
    await waitFor(() => expect(readBadgeCount('u-1', 'notifications')).toBe(2));
  });

  it('does not paint a signed-out device’s old number', () => {
    persistIdentity(userIdentity('u-1'));
    writeBadgeCount('u-1', 'notifications', 4);
    clearPersistedIdentity();
    mocks.session = {
      user: null,
      isLoading: false,
      notificationsUnread: null,
      notificationsUnreadFor: null,
    };

    const { result } = mountBadge();

    expect(result.current.unreadCount).toBe(0);
  });
});
