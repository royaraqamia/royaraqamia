'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { getUnreadCount, subscribeToNotificationChanges } from '@/frontend/api/notifications';
import { useSession } from '@/frontend/state/session-provider';
import type { Notification } from '@/shared/contracts/notifications';

interface NotificationBadgeValue {
  /** The number the bell draws. */
  unreadCount: number;
  /** Re-read the count from the server. */
  refresh: () => Promise<void>;
  /** A page's optimistic correction; the next refresh settles the real number. */
  setUnreadCount: (next: number | ((current: number) => number)) => void;
}

const NotificationBadgeContext = createContext<NotificationBadgeValue | undefined>(undefined);

/** A burst of inserts is one count read, not one per row. */
const REFRESH_AFTER_EVENT_MS = 400;

/**
 * The shell's notification badge and event stream.
 *
 * The feed itself is the notifications page's business: this provider is
 * mounted by the root layout, so every byte here is in every route's initial
 * JavaScript. It reads the count alone and keeps the shell's Realtime channel
 * open. The page owns its own rows and its own cache.
 */
export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const userId = user?.id ?? null;

  const [unreadCount, setCount] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setUnreadCount = useCallback((next: number | ((current: number) => number)) => {
    setCount((current) => Math.max(0, typeof next === 'function' ? next(current) : next));
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) {
      setCount(0);
      return;
    }

    try {
      setUnreadCount(await getUnreadCount());
    } catch {
      // A failed count read keeps the last number; the next event or mount asks
      // again.
    }
  }, [userId, setUnreadCount]);

  useEffect(() => {
    if (!userId) {
      setCount(0);
      return;
    }

    void refresh();
  }, [userId, refresh]);

  useEffect(() => {
    if (!user) return;

    const scheduleRefresh = () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        void refresh();
      }, REFRESH_AFTER_EVENT_MS);
    };

    const unsubscribe = subscribeToNotificationChanges(user.id, {
      onInsert: async (payload) => {
        const notification = payload.new as Notification;
        const { toast } = await import('sonner');
        toast(notification.title, {
          description: notification.body ?? undefined,
        });
        scheduleRefresh();
      },
      onUpdate: () => {
        scheduleRefresh();
      },
      onDelete: () => {
        scheduleRefresh();
      },
    });

    return () => {
      unsubscribe();
      if (refreshTimer.current) {
        clearTimeout(refreshTimer.current);
        refreshTimer.current = null;
      }
    };
  }, [user, refresh]);

  const value = useMemo(
    () => ({ unreadCount, refresh, setUnreadCount }),
    [unreadCount, refresh, setUnreadCount]
  );

  return (
    <NotificationBadgeContext.Provider value={value}>{children}</NotificationBadgeContext.Provider>
  );
}

export function useNotificationBadge() {
  const context = useContext(NotificationBadgeContext);
  if (context === undefined) {
    throw new Error('useNotificationBadge must be used within a NotificationProvider');
  }
  return context;
}
