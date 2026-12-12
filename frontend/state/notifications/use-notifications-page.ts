'use client';

import { useCallback, useEffect, useRef } from 'react';

import {
  deleteNotification,
  getNotifications,
  markAllAsRead,
  markAsRead,
  subscribeToNotificationChanges,
} from '@/frontend/api/notifications';
import { calculateTimeAgo } from '@/frontend/shared/format';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useNotificationBadge } from '@/frontend/state/NotificationContext';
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
 * shell keeps only the number the bell draws. The page opens its own Realtime
 * channel only while it is open, beside the shell's count channel.
 */
export function useNotificationsPage() {
  const { user, isLoading: isSessionLoading } = useSession();
  const { identity } = useLocalIdentity();
  const { unreadCount, refresh: refreshBadge, setUnreadCount } = useNotificationBadge();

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
    if (!user) return;

    return subscribeToNotificationChanges(
      user.id,
      {
        onInsert: (payload) => {
          apply({
            type: 'inserted',
            notification: withMeta(payload.new as Notification),
          });
        },
        onUpdate: (payload) => {
          apply({
            type: 'updated',
            notification: withMeta(payload.new as Notification),
          });
        },
        onDelete: (payload) => {
          apply({
            type: 'deleted',
            id: (payload.old as Record<string, unknown>).id as string,
          });
        },
      },
      // A second channel, only while this page is open; the shell keeps the
      // badge's channel.
      'notifications_feed'
    );
  }, [user, apply]);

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
