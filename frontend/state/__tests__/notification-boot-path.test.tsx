import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import type { MeResponse } from '@/shared/contracts/users';
import type { PostgresChangeHandlers } from '@/frontend/transport/supabase/realtime';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  subscribe: vi.fn(),
  getMe: vi.fn(),
  getUnreadCount: vi.fn(),
  subscribeToNotificationChanges: vi.fn(),
  handlers: null as PostgresChangeHandlers | null,
}));

const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('@/frontend/transport/supabase/client', () => ({
  hasBrowserSessionToken: () => true,
}));

vi.mock('@/frontend/api/auth', () => ({
  getSession: () => mocks.getSession(),
  subscribeToSessionChanges: (listener: () => void) => mocks.subscribe(listener),
}));

vi.mock('@/frontend/api/me', () => ({
  getMe: () => mocks.getMe(),
}));

vi.mock('@/frontend/api/notifications', () => ({
  getUnreadCount: () => mocks.getUnreadCount(),
  subscribeToNotificationChanges: (userId: string, handlers: PostgresChangeHandlers) =>
    mocks.subscribeToNotificationChanges(userId, handlers),
}));

vi.mock('@/frontend/api/assistant-identity', () => ({
  getAssistantIdentity: vi.fn(async () => ({ success: false })),
}));

vi.mock('@/frontend/transport/supabase/warm', () => ({ warmRealtimeSocket: vi.fn() }));
vi.mock('@/frontend/shared/plans/plan-limits', () => ({
  refreshPlanLimits: vi.fn(),
  clearPlanLimits: vi.fn(),
}));
vi.mock('@/frontend/shared/date-calendar-active', () => ({ setActiveDateCalendar: vi.fn() }));
vi.mock('@/frontend/shared/cache-maintenance', () => ({
  purgeServiceWorkerCaches: vi.fn(async () => {}),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/chats',
  useRouter: () => router,
}));

import { NotificationProvider, useNotificationBadge } from '@/frontend/state/NotificationContext';
import { SessionProvider } from '@/frontend/state/session-provider';

function session(userId: string): Session {
  return {
    access_token: 'token',
    refresh_token: 'refresh',
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: userId, email: `${userId}@example.com` },
  } as unknown as Session;
}

function me(patch: Partial<MeResponse> = {}): MeResponse {
  return {
    isAdmin: false,
    name: null,
    email: null,
    avatarUrl: null,
    username: null,
    bio: null,
    gender: null,
    dateCalendar: 'hijri',
    chatUnread: null,
    notificationsUnread: null,
    ...patch,
  };
}

function BellProbe() {
  const { unreadCount } = useNotificationBadge();
  return <span data-testid="bell">{unreadCount}</span>;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  mocks.handlers = null;
  mocks.getSession.mockResolvedValue(session('u-1'));
  mocks.getMe.mockResolvedValue(me({ notificationsUnread: 5 }));
  mocks.getUnreadCount.mockResolvedValue(9);
  mocks.subscribe.mockReturnValue(() => {});
  mocks.subscribeToNotificationChanges.mockImplementation(
    (_userId: string, handlers: PostgresChangeHandlers) => {
      mocks.handlers = handlers;
      return () => {};
    }
  );
});

afterEach(cleanup);

describe('the signed-in shell boot path (#2627)', () => {
  it('reads the bell badge from /api/me and opens no unread-count request before Realtime', async () => {
    render(
      <SessionProvider>
        <NotificationProvider>
          <BellProbe />
        </NotificationProvider>
      </SessionProvider>
    );

    await waitFor(() => expect(screen.getByTestId('bell')).toHaveTextContent('5'));
    expect(mocks.getMe).toHaveBeenCalledTimes(1);
    expect(mocks.getUnreadCount).not.toHaveBeenCalled();
    expect(mocks.subscribeToNotificationChanges).toHaveBeenCalledTimes(1);

    // Only a Realtime change triggers the dedicated refresh endpoint.
    mocks.getUnreadCount.mockResolvedValue(9);
    await act(async () => {
      await mocks.handlers?.onUpdate({
        new: {},
        old: {},
        eventType: 'UPDATE',
        schema: 'public',
        table: 'notifications',
      } as never);
    });

    await waitFor(() => expect(mocks.getUnreadCount).toHaveBeenCalledTimes(1), {
      timeout: 1_500,
    });
    await waitFor(() => expect(screen.getByTestId('bell')).toHaveTextContent('9'));
  });
});
