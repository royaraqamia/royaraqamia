'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { getUnreadCount, subscribeToNotificationChanges } from '@/frontend/api/notifications';
import { readBadgeCount, writeBadgeCount } from '@/frontend/shared/badge-counts-local';
import {
  identityUserId,
  readPersistedIdentity,
  subscribeToPersistedIdentity,
} from '@/frontend/shared/local-store/identity';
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
 * This tab is the only writer of the stored number, so a cross-tab
 * subscription would be bytes the shell pays for on every route without a
 * reader. A second tab reconciles on its own mount.
 */
const NO_SUBSCRIBE = () => () => {};

/**
 * The shell's notification badge and event stream.
 *
 * The feed itself is the notifications page's business: this provider is
 * mounted by the root layout, so every byte here is in every route's initial
 * JavaScript. It reads the count alone and keeps the shell's Realtime channel
 * open. The page owns its own rows and its own cache.
 *
 * The count is also recorded on the device (ADR-0268, #2404), one integer per
 * account in the badge store, so a reopen paints the number the member last
 * saw on the first client frame instead of a bell with nothing on it. The seed
 * is a paint, not a claim: every read settles it, and a failed read keeps the
 * last number rather than claiming zero.
 *
 * The initial count rides `/api/me` with the profile and Chats badge (#2627),
 * so a signed-in page boot opens no second authenticated request for the bell.
 * The dedicated count read remains for Realtime changes, the notifications page
 * and the fallback when the boot carried no count.
 */
export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user, isLoading, notificationsUnread, notificationsUnreadFor } = useSession();
  const userId = user?.id ?? null;
  // The pointer SessionProvider already keeps, so the bell paints before the
  // session check answers; the read below still waits for the id.
  const persisted = useSyncExternalStore(
    subscribeToPersistedIdentity,
    readPersistedIdentity,
    () => null
  );
  const paintUserId = userId ?? (isLoading && persisted ? identityUserId(persisted) : null);
  // Derived during render, not seeded through an effect: an effect paints one
  // empty frame first, which is the blank bell this removes.
  const seeded =
    useSyncExternalStore(
      NO_SUBSCRIBE,
      () => (paintUserId ? readBadgeCount(paintUserId, 'notifications') : null),
      () => null
    ) ?? 0;

  // The count is kept with the account it describes, so a switch cannot paint
  // the previous member's badge while the next boot read is still out.
  const [observed, setObserved] = useState<{ userId: string; count: number } | null>(null);
  const observedCount = observed && observed.userId === userId ? observed.count : null;
  // The answer `/api/me` already carried for this account and page life (#2627).
  const bootCount =
    userId !== null && notificationsUnreadFor === userId ? notificationsUnread : null;
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A live read or the boot answer settles this account once per page life, so
  // a Realtime refresh that lands before `/api/me` is not overwritten by it.
  const bootConsumedFor = useRef<string | null>(null);

  const settle = useCallback(
    (next: number) => {
      if (!userId) return;
      setObserved({ userId, count: next });
      // The server's answer is the next boot's copy. An optimistic correction
      // is not written: it is not a count the server confirmed.
      writeBadgeCount(userId, 'notifications', next);
    },
    [userId]
  );

  const setUnreadCount = useCallback(
    (next: number | ((current: number) => number)) => {
      if (!userId) return;
      setObserved((current) => {
        const currentCount = current && current.userId === userId ? current.count : null;
        // The derived seed is the number on screen when no read has landed yet.
        const base = currentCount ?? bootCount ?? seeded;
        return {
          userId,
          count: Math.max(0, typeof next === 'function' ? next(base) : next),
        };
      });
    },
    [userId, bootCount, seeded]
  );

  const refresh = useCallback(async () => {
    if (!userId) {
      setObserved(null);
      return;
    }
    // A read in flight or landed for this account supersedes the boot's answer.
    bootConsumedFor.current = userId;

    try {
      const next = await getUnreadCount();
      settle(next);
    } catch {
      // A failed count read keeps the last number; the next event or mount asks
      // again.
    }
  }, [userId, settle]);

  useEffect(() => {
    if (!userId) {
      bootConsumedFor.current = null;
      setObserved(null);
      return;
    }
    if (notificationsUnreadFor !== userId) return;
    if (bootConsumedFor.current === userId) return;
    bootConsumedFor.current = userId;

    if (notificationsUnread !== null) {
      settle(notificationsUnread);
      return;
    }
    // A failed or absent boot field keeps the bell's own read as its fallback.
    void refresh();
  }, [userId, notificationsUnreadFor, notificationsUnread, settle, refresh]);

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
    () => ({
      unreadCount: observedCount ?? bootCount ?? seeded,
      refresh,
      setUnreadCount,
    }),
    [observedCount, bootCount, seeded, refresh, setUnreadCount]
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
