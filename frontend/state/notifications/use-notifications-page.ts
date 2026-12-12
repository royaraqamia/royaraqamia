'use client';

import { useCallback, useEffect, useRef } from 'react';

import {
  deleteNotification,
  getNotifications,
  markAllAsRead,
  markAsRead,
} from '@/frontend/api/notifications';
import { calculateTimeAgo } from '@/frontend/shared/format';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useNotificationBadge, type NotificationEvent } from '@/frontend/state/NotificationContext';
import {
  notificationReducer,
  type NotificationAction,
} from '@/frontend/state/NotificationContext.reducer';
import { useSession } from '@/frontend/state/session-provider';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import type { Notification, NotificationWithMeta } from '@/shared/contracts/notifications';

const NO_NOTIFICATIONS: NotificationWithMeta[] = [];

function withMeta(notification: Notification): NotificationWithMeta {
  return { ...notification, timeAgo: calculateTimeAgo(notification.created_at) };
}

/**
 * `/notifications`: the member's feed.
 *
 * The rows live here, where the page can cache them with `useCachedRead`; the
 * shell keeps only the number the bell draws. Realtime is one channel in the
 * shell, fanned out through `subscribeToEvents`, so opening this page does not
 * add a second subscription.
 */
export function useNotificationsPage() {
  const { user, isLoading: isSessionLoading } = useSession();
  const { identity } = useLocalIdentity();
  const {
    unreadCount,
    refresh: refreshBadge,
    setUnreadCount,
    subscribeToEvents,
  } = useNotificationBadge();

  const feed = useCachedRead<NotificationWithMeta[]>({
    identity,
    key: 'notifications:list',
    read: async () => (await getNotifications()).map(withMeta),
    enabled: Boolean(user) && !isSessionLoading,
    // A notification's title and body belong to one member; the identity
    // partition keeps them and the synchronous snapshot stays out of it.
    sensitive: true,
    revalidateOn: ['mount'],
  });

  const setFeed = feed.setData;
  const refreshFeed = feed.refresh;
  const latest = useRef(feed.data);
  latest.current = feed.data;

  const apply = useCallback(
    (action: NotificationAction) => {
      setFeed((current) => {
        if (!current) return current;
        return notificationReducer(
          { notifications: current, unreadCount: 0, isLoading: false, failed: false },
          action
        ).notifications;
      });
    },
    [setFeed]
  );

  useEffect(() => {
    return subscribeToEvents((event: NotificationEvent) => {
      if (event.type === 'insert') {
        apply({ type: 'inserted', notification: withMeta(event.notification) });
      } else if (event.type === 'update') {
        apply({ type: 'updated', notification: withMeta(event.notification) });
      } else {
        apply({ type: 'deleted', id: event.id });
      }
    });
  }, [subscribeToEvents, apply]);

  const handleMarkAsRead = useCallback(
    async (id: string) => {
      apply({ type: 'markedRead', id, readAt: new Date().toISOString() });
      setUnreadCount((current) => Math.max(0, current - 1));
      try {
        await markAsRead(id);
      } catch {
        void refreshFeed();
        void refreshBadge();
      }
    },
    [apply, setUnreadCount, refreshFeed, refreshBadge]
  );

  const handleMarkAllAsRead = useCallback(async () => {
    const snapshot = latest.current ?? NO_NOTIFICATIONS;
    apply({ type: 'allMarkedRead', readAt: new Date().toISOString() });
    setUnreadCount(0);
    try {
      await markAllAsRead();
    } catch {
      apply({ type: 'restored', notifications: snapshot });
      void refreshBadge();
    }
  }, [apply, setUnreadCount, refreshBadge]);

  const handleDelete = useCallback(
    async (id: string) => {
      const target = latest.current?.find((notification) => notification.id === id);
      apply({ type: 'deleted', id });
      if (target && !target.is_read) setUnreadCount((current) => Math.max(0, current - 1));
      try {
        await deleteNotification(id);
      } catch {
        void refreshFeed();
        void refreshBadge();
      }
    },
    [apply, setUnreadCount, refreshFeed, refreshBadge]
  );

  const refresh = useCallback(async () => {
    await Promise.all([refreshFeed(), refreshBadge()]);
  }, [refreshFeed, refreshBadge]);

  return {
    notifications: feed.data ?? NO_NOTIFICATIONS,
    unreadCount,
    isLoading: feed.isLoading,
    failed: feed.failed,
    markAsRead: handleMarkAsRead,
    markAllAsRead: handleMarkAllAsRead,
    deleteNotification: handleDelete,
    refresh,
  };
}
