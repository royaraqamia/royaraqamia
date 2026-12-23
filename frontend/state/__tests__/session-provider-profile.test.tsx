import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import type { MeResponse } from '@/shared/contracts/users';

const mocks = vi.hoisted(() => ({
  hasToken: true,
  getSession: vi.fn(),
  getMe: vi.fn(),
  subscribe: vi.fn(),
}));

/** A stable router, as the real hook is: a new object per render restarts the boot. */
const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('@/frontend/transport/supabase/client', () => ({
  hasBrowserSessionToken: () => mocks.hasToken,
}));

vi.mock('@/frontend/api/auth', () => ({
  getSession: () => mocks.getSession(),
  subscribeToSessionChanges: (listener: () => void) => mocks.subscribe(listener),
}));

vi.mock('@/frontend/api/me', () => ({
  getMe: () => mocks.getMe(),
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
  usePathname: () => '/account',
  useRouter: () => router,
}));

import { SessionProvider, useSession } from '@/frontend/state/session-provider';
import { persistIdentity, userIdentity } from '@/frontend/shared/local-store/identity';
import {
  readCachedProfileRaw,
  writeCachedProfile,
  type CachedProfile,
} from '@/frontend/shared/session-profile-local';

function cached(patch: Partial<CachedProfile> = {}): CachedProfile {
  return {
    name: null,
    avatarUrl: null,
    bio: null,
    email: null,
    username: null,
    gender: null,
    dateCalendar: 'hijri',
    isAdmin: false,
    assistantName: null,
    assistantVoice: 'feminine',
    assistantAvatarUrl: null,
    ...patch,
  };
}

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

function Probe() {
  const {
    profileName,
    profileEmail,
    profileUsername,
    dateCalendar,
    isAdmin,
    notificationsUnread,
    notificationsUnreadFor,
    assistantName,
    assistantVoice,
    isLoading,
    user,
    hasLiveSession,
    isUnconfirmed,
  } = useSession();

  return (
    <div>
      <span data-testid="name">{profileName ?? 'none'}</span>
      <span data-testid="email">{profileEmail ?? 'none'}</span>
      <span data-testid="username">{profileUsername ?? 'none'}</span>
      <span data-testid="calendar">{dateCalendar}</span>
      <span data-testid="admin">{isAdmin ? 'admin' : 'member'}</span>
      <span data-testid="alerts">{notificationsUnread ?? 'none'}</span>
      <span data-testid="alerts-for">{notificationsUnreadFor ?? 'none'}</span>
      <span data-testid="assistant">{assistantName}</span>
      <span data-testid="voice">{assistantVoice}</span>
      <span data-testid="user">{user?.id ?? 'none'}</span>
      <span data-testid="loading">{isLoading ? 'loading' : 'settled'}</span>
      <span data-testid="live">{hasLiveSession ? 'live' : 'not-live'}</span>
      <span data-testid="unconfirmed">{isUnconfirmed ? 'unconfirmed' : 'confirmed'}</span>
    </div>
  );
}

function renderBoot() {
  return render(
    <SessionProvider>
      <Probe />
    </SessionProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  mocks.hasToken = true;
  mocks.getSession.mockReset();
  mocks.getMe.mockReset();
  mocks.subscribe.mockReset();
  mocks.subscribe.mockReturnValue(() => {});
  mocks.getMe.mockResolvedValue(me());
});

afterEach(cleanup);

/** The device's copy is the first paint; the network reconciles behind it (#2399). */
describe('the session profile paints from the device', () => {
  it('paints the last profile while the session check is still running', () => {
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile('u-1', cached({ name: 'أحمد', bio: 'كاتب' }));
    mocks.getSession.mockReturnValue(new Promise(() => {}));

    renderBoot();

    expect(screen.getByTestId('name')).toHaveTextContent('أحمد');
    expect(screen.getByTestId('user')).toHaveTextContent('none');
    expect(screen.getByTestId('loading')).toHaveTextContent('loading');
  });

  it('reconciles the device copy with the server answer and rewrites it', async () => {
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile('u-1', cached({ name: 'الاسم القديم' }));
    mocks.getSession.mockResolvedValue(session('u-1'));
    mocks.getMe.mockResolvedValue(
      me({ name: 'الاسم الجديد', bio: 'نبذة جديدة', notificationsUnread: 4 })
    );

    renderBoot();

    expect(screen.getByTestId('name')).toHaveTextContent('الاسم القديم');
    await waitFor(() => expect(screen.getByTestId('name')).toHaveTextContent('الاسم الجديد'));
    expect(readCachedProfileRaw('u-1')).toContain('نبذة جديدة');
    expect(readCachedProfileRaw('u-1')).toContain('الاسم الجديد');
    // The bell's boot count and the account it answers for are published
    // together with the profile (#2627).
    expect(screen.getByTestId('alerts')).toHaveTextContent('4');
    expect(screen.getByTestId('alerts-for')).toHaveTextContent('u-1');
  });

  it('keeps the device copy and the remembered member when the check cannot answer', async () => {
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile('u-1', cached({ name: 'أحمد', bio: 'كاتب' }));
    mocks.getSession.mockRejectedValue(new Error('offline'));

    renderBoot();

    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('settled'));
    expect(screen.getByTestId('name')).toHaveTextContent('أحمد');
    // The remembered account paints its own screens read-only rather than a
    // guest prompt; no live credential is invented.
    expect(screen.getByTestId('user')).toHaveTextContent('u-1');
    expect(screen.getByTestId('live')).toHaveTextContent('not-live');
    expect(screen.getByTestId('unconfirmed')).toHaveTextContent('unconfirmed');
  });

  it('reconciles to live when the native coordinator pushes a session after a failed check', async () => {
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile('u-1', cached({ name: 'أحمد' }));
    mocks.getSession.mockRejectedValue(new Error('offline'));

    renderBoot();

    await waitFor(() => expect(screen.getByTestId('unconfirmed')).toHaveTextContent('unconfirmed'));
    await waitFor(() => expect(mocks.subscribe).toHaveBeenCalled());
    const notify = mocks.subscribe.mock.calls.at(-1)?.[0] as (next: Session | null) => void;

    act(() => notify(session('u-1')));

    await waitFor(() => expect(screen.getByTestId('live')).toHaveTextContent('live'));
    expect(screen.getByTestId('unconfirmed')).toHaveTextContent('confirmed');
  });

  it('keeps every cached account field and the assistant identity offline', async () => {
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile(
      'u-1',
      cached({
        name: 'أحمد',
        email: 'ahmad@example.com',
        username: 'ahmad',
        dateCalendar: 'gregorian',
        isAdmin: true,
        assistantName: 'حكيم',
        assistantVoice: 'masculine',
      })
    );
    mocks.getSession.mockRejectedValue(new Error('offline'));

    renderBoot();

    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('settled'));
    expect(screen.getByTestId('email')).toHaveTextContent('ahmad@example.com');
    expect(screen.getByTestId('username')).toHaveTextContent('ahmad');
    expect(screen.getByTestId('calendar')).toHaveTextContent('gregorian');
    expect(screen.getByTestId('admin')).toHaveTextContent('admin');
    expect(screen.getByTestId('assistant')).toHaveTextContent('حكيم');
    expect(screen.getByTestId('voice')).toHaveTextContent('masculine');
  });

  it('never paints another account’s profile while the session resolves', async () => {
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile('u-1', cached({ name: 'أحمد' }));
    mocks.getSession.mockResolvedValue(session('u-2'));
    mocks.getMe.mockReturnValue(new Promise(() => {}));

    renderBoot();

    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('u-2'));
    expect(screen.getByTestId('name')).toHaveTextContent('none');
  });

  it('purges the device copy when the session expires', async () => {
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile('u-1', cached({ name: 'أحمد' }));
    mocks.getSession.mockResolvedValue(session('u-1'));

    renderBoot();

    // The expiry only exists once a session was there: wait for the boot to
    // have resolved the account, not merely for the listener to attach.
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('u-1'));
    await waitFor(() => expect(mocks.subscribe).toHaveBeenCalled());
    const notify = mocks.subscribe.mock.calls.at(-1)?.[0] as (next: Session | null) => void;

    act(() => notify(null));

    await waitFor(() => expect(screen.getByTestId('name')).toHaveTextContent('none'));
    expect(readCachedProfileRaw('u-1')).toBeNull();
  });
});
