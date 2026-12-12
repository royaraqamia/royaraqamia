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

/** One Realtime change, for the notifications page's feed. */
export type NotificationEvent =
  | { type: 'insert'; notification: Notification }
  | { type: 'update'; notification: Notification }
  | { type: 'delete'; id: string };

interface NotificationBadgeValue {
  /** The number the bell draws. */
  unreadCount: number;
  /** Re-read the count from the server. */
  refresh: () => Promise<void>;
  /** A page's optimistic correction; the next refresh settles the real number. */
  setUnreadCount: (next: number | ((current: number) => number)) => void;
  /**
   * The page's feed subscribes here instead of opening a second Realtime
   * channel. The shell owns the event stream; the page owns the rows.
   */
  subscribeToEvents: (listener: (event: NotificationEvent) => void) => () => void;
}

const NotificationBadgeContext = createContext<NotificationBadgeValue | undefined>(undefined);

/** The badge's last number, so a reopen paints it before the count answers. */
const COUNT_KEY_PREFIX = 'royaraqamia:notifications:unread:';
/** A burst of inserts is one count read, not one per row. */
const REFRESH_AFTER_EVENT_MS = 400;

function countKey(userId: string): string {
  return `${COUNT_KEY_PREFIX}${userId}`;
}

function readStoredCount(userId: string): number | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.localStorage.getItem(countKey(userId));
    if (raw === null) return null;
    const count = Number(raw);
    return Number.isInteger(count) && count >= 0 ? count : null;
  } catch {
    return null;
  }
}

function writeStoredCount(userId: string, count: number): void {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(countKey(userId), String(count));
  } catch {
    // A badge that cannot be remembered is not worth failing a read for.
  }
}

/**
 * The shell's notification badge and event stream.
 *
 * The feed itself is the notifications page's business: this provider is
 * mounted by the root layout, so every byte here is in every route's initial
 * JavaScript. It reads the count alone, remembers it on the device, and keeps
 * one Realtime channel open. The page subscribes to the changes through
 * `subscribeToEvents` and caches the rows itself.
 */
export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const userId = user?.id ?? null;

  const [unreadCount, setCount] = useState(0);
  const countRef = useRef(0);
  const listeners = useRef(new Set<(event: NotificationEvent) => void>());
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setUnreadCount = useCallback(
    (next: number | ((current: number) => number)) => {
      const value = Math.max(0, typeof next === 'function' ? next(countRef.current) : next);
      countRef.current = value;
      setCount(value);
      if (userId) writeStoredCount(userId, value);
    },
    [userId]
  );

  const refresh = useCallback(async () => {
    if (!userId) {
      countRef.current = 0;
      setCount(0);
      return;
    }

    try {
      setUnreadCount(await getUnreadCount());
    } catch {
      // A failed count read keeps the remembered number; the next event or
      // mount asks again.
    }
  }, [userId, setUnreadCount]);

  useEffect(() => {
    if (!userId) {
      countRef.current = 0;
      setCount(0);
      return;
    }

    countRef.current = readStoredCount(userId) ?? 0;
    setCount(countRef.current);
    void refresh();
  }, [userId, refresh]);

  useEffect(() => {
    if (!user) return;

    const emit = (event: NotificationEvent) => {
      for (const listener of listeners.current) listener(event);
    };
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
        emit({ type: 'insert', notification });
        const { toast } = await import('sonner');
        toast(notification.title, {
          description: notification.body ?? undefined,
        });
        scheduleRefresh();
      },
      onUpdate: (payload) => {
        emit({ type: 'update', notification: payload.new as Notification });
        scheduleRefresh();
      },
      onDelete: (payload) => {
        const deletedId = (payload.old as Record<string, unknown>).id as string;
        emit({ type: 'delete', id: deletedId });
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

  const subscribeToEvents = useCallback((listener: (event: NotificationEvent) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const value = useMemo(
    () => ({ unreadCount, refresh, setUnreadCount, subscribeToEvents }),
    [unreadCount, refresh, setUnreadCount, subscribeToEvents]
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
