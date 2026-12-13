import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import { clearMemoryCache } from '@/frontend/state/cached-read/memory';
import { readStoreEntry } from '@/frontend/state/cached-read/store';
import { useNotificationsPage } from '@/frontend/state/notifications/use-notifications-page';
import type { NotificationWithMeta } from '@/shared/contracts/notifications';
import type { PostgresChangeHandlers } from '@/frontend/transport/supabase/realtime';

const badge = vi.hoisted(() => ({
  unreadCount: 2,
  refresh: vi.fn(),
  setUnreadCount: vi.fn(),
}));

const mocks = vi.hoisted(() => ({
  getNotifications: vi.fn(),
  markAsRead: vi.fn(),
  markAllAsRead: vi.fn(),
  deleteNotification: vi.fn(),
  subscribeToNotificationChanges: vi.fn(),
  handlers: null as PostgresChangeHandlers | null,
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: { id: 'u-1' }, isLoading: false }),
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({ identity: userIdentity('u-1') }),
}));

vi.mock('@/frontend/state/NotificationContext', () => ({
  useNotificationBadge: () => badge,
}));

vi.mock('@/frontend/api/notifications', () => ({
  getNotifications: mocks.getNotifications,
  markAsRead: mocks.markAsRead,
  markAllAsRead: mocks.markAllAsRead,
  deleteNotification: mocks.deleteNotification,
  subscribeToNotificationChanges: mocks.subscribeToNotificationChanges,
}));

/** The rows the page would draw; a list that has not answered draws none. */
function rowsOf(hook: ReturnType<typeof useNotificationsPage>): NotificationWithMeta[] {
  return hook.list.screen === 'rows' ? hook.list.rows : [];
}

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

beforeEach(() => {
  window.localStorage.clear();
  clearMemoryCache();
  vi.clearAllMocks();
  mocks.handlers = null;
  mocks.subscribeToNotificationChanges.mockImplementation(
    (_userId: string, handlers: PostgresChangeHandlers) => {
      mocks.handlers = handlers;
      return () => {};
    }
  );
  mocks.getNotifications.mockResolvedValue([makeNotif('n-1'), makeNotif('n-2')]);
  mocks.markAsRead.mockResolvedValue(undefined);
  mocks.markAllAsRead.mockResolvedValue(undefined);
  mocks.deleteNotification.mockResolvedValue(undefined);
});

describe('useNotificationsPage', () => {
  it('reads the feed and exposes the badge count beside it', async () => {
    const { result } = renderHook(() => useNotificationsPage());

    await waitFor(() => expect(rowsOf(result.current)).toHaveLength(2));
    expect(result.current.unreadCount).toBe(2);
    expect(mocks.getNotifications).toHaveBeenCalledTimes(1);
  });

  it('waits on the read instead of calling an unanswered list empty (#2139)', async () => {
    let answer: (rows: unknown[]) => void = () => {};
    mocks.getNotifications.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );

    const { result } = renderHook(() => useNotificationsPage());

    await waitFor(() => expect(result.current.list.screen).toBe('loading'));

    await act(async () => answer([]));
    await waitFor(() => expect(result.current.list.screen).toBe('empty'));
  });

  it('marks one row read and takes one off the badge', async () => {
    const { result } = renderHook(() => useNotificationsPage());
    await waitFor(() => expect(rowsOf(result.current)).toHaveLength(2));

    await result.current.markAsRead('n-1');

    expect(mocks.markAsRead).toHaveBeenCalledWith('n-1');
    expect(badge.setUnreadCount).toHaveBeenCalled();
    const update = badge.setUnreadCount.mock.calls[0]![0] as (current: number) => number;
    expect(update(2)).toBe(1);
    expect(rowsOf(result.current).find((row) => row.id === 'n-1')?.is_read).toBe(true);
  });

  it('marks every row read and clears the badge together', async () => {
    const { result } = renderHook(() => useNotificationsPage());
    await waitFor(() => expect(rowsOf(result.current)).toHaveLength(2));

    await result.current.markAllAsRead();

    expect(mocks.markAllAsRead).toHaveBeenCalledTimes(1);
    expect(badge.setUnreadCount).toHaveBeenCalledWith(0);
    expect(rowsOf(result.current).every((row) => row.is_read)).toBe(true);
  });

  it('removes a deleted unread row and takes one off the badge', async () => {
    const { result } = renderHook(() => useNotificationsPage());
    await waitFor(() => expect(rowsOf(result.current)).toHaveLength(2));

    await result.current.deleteNotification('n-1');

    expect(mocks.deleteNotification).toHaveBeenCalledWith('n-1');
    expect(badge.setUnreadCount).toHaveBeenCalled();
    expect(rowsOf(result.current).map((row) => row.id)).toEqual(['n-2']);
  });

  it("applies a Realtime insert on the page's own channel", async () => {
    const { result } = renderHook(() => useNotificationsPage());
    await waitFor(() => expect(rowsOf(result.current)).toHaveLength(2));
    await waitFor(() => expect(mocks.handlers).not.toBeNull());

    act(() =>
      mocks.handlers?.onInsert({
        new: makeNotif('n-3'),
        old: {},
        eventType: 'INSERT',
        schema: 'public',
        table: 'notifications',
      } as never)
    );

    await waitFor(() => expect(rowsOf(result.current)[0]?.id).toBe('n-3'));
  });

  it('paints the cached feed on a reopen before the network answers', async () => {
    const first = renderHook(() => useNotificationsPage());
    await waitFor(() => expect(rowsOf(first.result.current)).toHaveLength(2));

    await waitFor(async () => {
      await expect(
        readStoreEntry(userIdentity('u-1'), 'notifications:list', 1, Infinity)
      ).resolves.not.toBeNull();
    });
    first.unmount();
    clearMemoryCache();

    mocks.getNotifications.mockReturnValue(new Promise<never>(() => {}));
    const second = renderHook(() => useNotificationsPage());

    await waitFor(() => expect(rowsOf(second.result.current)).toHaveLength(2));
  });
});
