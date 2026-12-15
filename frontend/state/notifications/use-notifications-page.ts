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
import { useNotificationBadge } from '@/frontend/state/NotificationContext';
import { useSession } from '@/frontend/state/session-provider';
import { useAccountList } from '@/frontend/state/use-account-list';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import type { Notification, NotificationWithMeta } from '@/shared/contracts/notifications';

const NO_NOTIFICATIONS: NotificationWithMeta[] = [];

type FeedChange =
  | { type: 'insert'; notification: NotificationWithMeta }
  | { type: 'update'; notification: NotificationWithMeta }
  | { type: 'delete'; id: string }
  | { type: 'read'; id: string; readAt: string }
  | { type: 'readAll'; readAt: string }
  | { type: 'restore'; notifications: NotificationWithMeta[] };

function withMeta(notification: Notification): NotificationWithMeta {
  return { ...notification, timeAgo: calculateTimeAgo(notification.created_at) };
}

/**
 * `/notifications`: the member's feed.
 *
 * The rows live here, where the page can cache them with `useCachedRead`; the
 * shell keeps only the number the bell draws. The page opens its own Realtime
 * channel only while it is open, beside the shell's count channel.
 *
 * `list` is the screen's one truth: the session gate, the cached paint and the
 * read's own state are resolved here, so the view cannot draw the guest prompt
 * while the session is still out or the empty sentence before the feed answers
 * (#2139).
 */
export function useNotificationsPage() {
  const session = useSession();
  const { user } = session;
  const hasLiveSession =
    typeof (session as { hasLiveSession?: unknown }).hasLiveSession === 'boolean'
      ? (session as { hasLiveSession: boolean }).hasLiveSession
      : Boolean(user);
  const { identity } = useLocalIdentity();
  const { unreadCount, refresh: refreshBadge, setUnreadCount } = useNotificationBadge();

  const { list, read: feed } = useAccountList<NotificationWithMeta>({
    identity,
    key: 'notifications:list',
    read: async () => (await getNotifications()).map(withMeta),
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
    (change: FeedChange) => {
      setFeed((current) => {
        if (!current) return current;
        switch (change.type) {
          case 'insert':
            return current.some((row) => row.id === change.notification.id)
              ? current
              : [change.notification, ...current];
          case 'update':
            return current.map((row) =>
              row.id === change.notification.id ? change.notification : row
            );
          case 'delete':
            return current.filter((row) => row.id !== change.id);
          case 'read':
            return current.map((row) =>
              row.id === change.id ? { ...row, is_read: true, read_at: change.readAt } : row
            );
          case 'readAll':
            return current.map((row) => ({
              ...row,
              is_read: true,
              read_at: row.read_at ?? change.readAt,
            }));
          case 'restore':
            return change.notifications;
        }
      });
    },
    [setFeed]
  );

  useEffect(() => {
    if (!hasLiveSession || !user) return;

    return subscribeToNotificationChanges(
      user.id,
      {
        onInsert: (payload) => {
          apply({ type: 'insert', notification: withMeta(payload.new as Notification) });
        },
        onUpdate: (payload) => {
          apply({ type: 'update', notification: withMeta(payload.new as Notification) });
        },
        onDelete: (payload) => {
          apply({ type: 'delete', id: (payload.old as Record<string, unknown>).id as string });
        },
      },
      // A second channel, only while this page is open; the shell keeps the
      // badge's channel.
      'notifications_feed'
    );
  }, [hasLiveSession, user, apply]);

  const handleMarkAsRead = useCallback(
    async (id: string) => {
      apply({ type: 'read', id, readAt: new Date().toISOString() });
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
    apply({ type: 'readAll', readAt: new Date().toISOString() });
    setUnreadCount(0);
    try {
      await markAllAsRead();
    } catch {
      apply({ type: 'restore', notifications: snapshot });
      void refreshBadge();
    }
  }, [apply, setUnreadCount, refreshBadge]);

  const handleDelete = useCallback(
    async (id: string) => {
      const target = latest.current?.find((notification) => notification.id === id);
      apply({ type: 'delete', id });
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
    list,
    unreadCount,
    markAsRead: handleMarkAsRead,
    markAllAsRead: handleMarkAllAsRead,
    deleteNotification: handleDelete,
    refresh,
  };
}
