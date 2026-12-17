import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRequest, MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    status?: number;

    constructor(message: string, status?: number) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }

    get isNetworkError(): boolean {
      return this.status === undefined;
    }
  }

  return { mockRequest: vi.fn(), MockApiError };
});

const {
  mockReleasePushSubscription,
  mockUnregisterNativePush,
  mockCreateClient,
  mockSignOut,
  mockPurgeCaches,
} = vi.hoisted(() => ({
  mockReleasePushSubscription: vi.fn(),
  mockUnregisterNativePush: vi.fn(),
  mockCreateClient: vi.fn(),
  mockSignOut: vi.fn(),
  mockPurgeCaches: vi.fn(),
}));

vi.mock('@/frontend/transport/http', () => ({
  request: mockRequest,
  ApiError: MockApiError,
}));

vi.mock('@/frontend/api/push', () => ({
  releasePushSubscription: mockReleasePushSubscription,
}));

vi.mock('@/frontend/api/push-native', () => ({
  unregisterNativePush: mockUnregisterNativePush,
}));

vi.mock('@/frontend/transport/supabase/client', () => ({
  createClient: mockCreateClient,
}));

vi.mock('@/frontend/shared/cache-maintenance', () => ({
  purgeServiceWorkerCaches: mockPurgeCaches,
}));

import {
  login,
  logout,
  resetPassword,
  resendOtp,
  signOutSession,
  signup,
  updatePassword,
  verifyOtp,
} from '../auth';
import {
  persistIdentity,
  readPersistedIdentity,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import { readCachedProfileRaw, writeCachedProfile } from '@/frontend/shared/session-profile-local';

// The forms act on this flag: a request that never left must not be reported as
// a credential or validation error (ADR-0031, #368).
describe('auth failures know whether the request reached the server', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('marks a login whose fetch never left as offline', async () => {
    mockRequest.mockRejectedValue(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(
      login({ email: 'a@b.c', password: 'x', redirectTo: null, turnstileToken: '' })
    ).resolves.toMatchObject({ ok: false, offline: true, message: 'تعذّر الاتصال بالخادم.' });
  });

  it('does not call a server-answered login offline', async () => {
    mockRequest.mockRejectedValue(new MockApiError('بيانات الدُّخول غير صحيحة.', 401));

    await expect(
      login({ email: 'a@b.c', password: 'x', redirectTo: null, turnstileToken: '' })
    ).resolves.toMatchObject({ ok: false, offline: false });
  });

  it('carries the same distinction through sign-up', async () => {
    mockRequest.mockRejectedValueOnce(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(
      signup({ name: 'س', email: 'a@b.c', password: 'x', redirectTo: null, turnstileToken: '' })
    ).resolves.toMatchObject({ ok: false, offline: true });
  });

  it('carries it through OTP verification', async () => {
    mockRequest.mockRejectedValueOnce(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(
      verifyOtp({ email: 'a@b.c', otp: '123456', redirectTo: null })
    ).resolves.toMatchObject({ ok: false, offline: true });
  });

  it('reports a resend that reached the server as success with its message', async () => {
    mockRequest.mockResolvedValue({ message: 'أُعيد الإرسال.' });

    await expect(resendOtp({ email: 'a@b.c', turnstileToken: 't' })).resolves.toEqual({
      ok: true,
      message: 'أُعيد الإرسال.',
    });
  });

  it('reports a failed resend instead of showing it as a sent code', async () => {
    mockRequest.mockRejectedValue(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(resendOtp({ email: 'a@b.c', turnstileToken: 't' })).resolves.toMatchObject({
      ok: false,
      offline: true,
    });
  });

  it('keeps a password reset failure distinguishable too', async () => {
    mockRequest.mockRejectedValueOnce(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(resetPassword({ email: 'a@b.c', turnstileToken: 't' })).resolves.toMatchObject({
      ok: false,
      offline: true,
    });
  });

  it('carries the Turnstile token to both endpoints that send mail', async () => {
    mockRequest.mockResolvedValue({ message: 'تم.' });

    await resetPassword({ email: 'a@b.c', turnstileToken: 'reset-token' });
    expect(mockRequest).toHaveBeenCalledWith('/auth/api/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: 'a@b.c',
        redirectTo: null,
        turnstileToken: 'reset-token',
      }),
    });

    await resendOtp({ email: 'a@b.c', turnstileToken: 'resend-token' });
    expect(mockRequest).toHaveBeenCalledWith('/auth/api/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email: 'a@b.c', turnstileToken: 'resend-token' }),
    });
  });

  it('keeps the password update failure distinguishable too', async () => {
    mockRequest.mockRejectedValueOnce(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(
      updatePassword({
        password: 'x',
        confirmPassword: 'x',
        token: 't',
        email: 'a@b.c',
        redirectTo: null,
      })
    ).resolves.toMatchObject({ ok: false, offline: true });
  });
});

describe('sign-out releases this browser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReleasePushSubscription.mockResolvedValue(undefined);
    mockUnregisterNativePush.mockResolvedValue(undefined);
    mockSignOut.mockResolvedValue(undefined);
    mockCreateClient.mockResolvedValue({ auth: { signOut: mockSignOut } });
    mockPurgeCaches.mockResolvedValue(true);
    mockRequest.mockResolvedValue({ success: true });
  });

  it('signOutSession releases browser push while the session is still valid', async () => {
    const order: string[] = [];
    mockReleasePushSubscription.mockImplementation(async () => {
      order.push('release');
    });
    mockSignOut.mockImplementation(async () => {
      order.push('signOut');
    });

    await signOutSession();

    expect(order).toEqual(['release', 'signOut']);
    expect(mockUnregisterNativePush).toHaveBeenCalledTimes(1);
    expect(mockPurgeCaches).toHaveBeenCalledTimes(1);
  });

  it('removes the account profile this device painted (#2399)', async () => {
    window.localStorage.clear();
    persistIdentity(userIdentity('u-1'));
    writeCachedProfile('u-1', {
      name: 'أحمد',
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
    });

    await signOutSession();

    expect(readCachedProfileRaw('u-1')).toBeNull();
    expect(readPersistedIdentity()).toBeNull();
  });

  it('logout releases browser push before ending the server session', async () => {
    const order: string[] = [];
    mockReleasePushSubscription.mockImplementation(async () => {
      order.push('release');
    });
    mockRequest.mockImplementation(async (url: string) => {
      if (url === '/auth/api/logout') order.push('logout');
      return { success: true };
    });

    await logout();

    expect(order).toEqual(['release', 'logout']);
    expect(mockUnregisterNativePush).toHaveBeenCalledTimes(1);
  });
});
