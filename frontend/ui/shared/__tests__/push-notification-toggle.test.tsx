import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { PushNotificationToggle } from '../push-notification-toggle';

const { mocks } = vi.hoisted(() => ({
  mocks: {
    isPushSupported: vi.fn(),
    isPushDisabledByUser: vi.fn(),
    isPushSubscriptionPendingSync: vi.fn(),
    setPushDisabledByUser: vi.fn(),
    applicationServerKeyMatches: vi.fn(),
    pushRetryKind: vi.fn(),
    subscribeToPush: vi.fn(),
    unsubscribeFromPush: vi.fn(),
    refreshSubscriptionLiveness: vi.fn(),
  },
}));

const { nativeMocks } = vi.hoisted(() => ({
  nativeMocks: {
    isNativePushSupported: vi.fn(),
    hasNativePushToken: vi.fn(),
    registerNativePush: vi.fn(),
    unregisterNativePush: vi.fn(),
    healNativePushRegistration: vi.fn(),
    installNativePushHandlers: vi.fn(),
  },
}));

vi.mock('@/frontend/api/push', () => mocks);
vi.mock('@/frontend/api/push-native', () => nativeMocks);

/* The row is a switch only for a member; a guest gets the account page's gate. */
const session = vi.hoisted(() => ({
  user: { id: 'u1' } as { id: string } | null,
  isLoading: false,
}));
vi.mock('@/frontend/state/session-provider', () => ({ useSession: () => session }));

function installGlobals({ existing = false } = {}) {
  const subscription = {
    endpoint: 'https://push.example.com/sub-id',
    unsubscribe: vi.fn(async () => true),
  };
  const registration = {
    pushManager: {
      getSubscription: vi.fn(async () => (existing ? subscription : null)),
      subscribe: vi.fn(),
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(window, 'Notification', {
    value: { permission: 'granted', requestPermission: vi.fn() },
    configurable: true,
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    value: { ready: Promise.resolve(registration) },
    configurable: true,
  });
  return { registration, subscription };
}

beforeEach(() => {
  vi.clearAllMocks();
  session.user = { id: 'u1' };
  mocks.isPushSupported.mockReturnValue(true);
  mocks.isPushDisabledByUser.mockReturnValue(false);
  mocks.isPushSubscriptionPendingSync.mockReturnValue(false);
  mocks.applicationServerKeyMatches.mockReturnValue(true);
  mocks.pushRetryKind.mockReturnValue(null);
  mocks.refreshSubscriptionLiveness.mockResolvedValue('subscribed');
  mocks.subscribeToPush.mockResolvedValue('subscribed');
  mocks.unsubscribeFromPush.mockResolvedValue(undefined);
  nativeMocks.isNativePushSupported.mockReturnValue(false);
  nativeMocks.hasNativePushToken.mockReturnValue(false);
  nativeMocks.registerNativePush.mockResolvedValue('registered');
  nativeMocks.unregisterNativePush.mockResolvedValue(undefined);
  installGlobals();
});

describe('PushNotificationToggle auto-heal', () => {
  it('does not auto-re-subscribe when the user has explicitly disabled push', async () => {
    mocks.isPushDisabledByUser.mockReturnValue(true);
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    await waitFor(() => {
      expect(mocks.subscribeToPush).not.toHaveBeenCalled();
    });
    const button = await screen.findByRole('switch');
    expect(button).toHaveAttribute('aria-checked', 'false');
  });

  it('shows push as disabled even when a browser-side subscription exists but the preference is off', async () => {
    mocks.isPushDisabledByUser.mockReturnValue(true);
    installGlobals({ existing: true });
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    const button = await screen.findByRole('switch');
    expect(button).toHaveAttribute('aria-checked', 'false');
    expect(mocks.subscribeToPush).not.toHaveBeenCalled();
  });

  it('auto-heals a dropped subscription when the user has not disabled push', async () => {
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    await waitFor(() => {
      expect(mocks.subscribeToPush).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps a subscription whose application server key still matches and refreshes its liveness', async () => {
    const { subscription } = installGlobals({ existing: true });
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    await waitFor(() => {
      expect(mocks.applicationServerKeyMatches).toHaveBeenCalled();
    });
    expect(mocks.subscribeToPush).not.toHaveBeenCalled();
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mocks.refreshSubscriptionLiveness).toHaveBeenCalledWith(
        expect.objectContaining({ endpoint: subscription.endpoint })
      );
    });
  });

  it('re-subscribes automatically after a VAPID key rotation', async () => {
    const { subscription } = installGlobals({ existing: true });
    mocks.applicationServerKeyMatches.mockReturnValue(false);
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    await waitFor(() => {
      expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(mocks.subscribeToPush).toHaveBeenCalledTimes(1);
    });
  });

  it('disables push through unsubscribeFromPush when toggled off', async () => {
    installGlobals({ existing: true });
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    await waitFor(() => {
      expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    });
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => {
      expect(mocks.unsubscribeFromPush).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * ADR-0031: the surface names the connection. It used to report the same
   * "notifications are blocked in your browser — enable them in site settings"
   * message it shows for a real permission denial, which sent the user to a
   * setting that was never the problem and offered no retry.
   */
  it('names the connection when the server cannot be reached, and stays retryable', async () => {
    mocks.subscribeToPush.mockResolvedValue('unreachable');
    render(<PushNotificationToggle onRequireAuth={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/تعذَّر تفعيل الإشعارات/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/محظورة/)).not.toBeInTheDocument();

    // The toggle itself is the retry; the server being unreachable is a moment,
    // not a setting.
    const button = screen.getByRole('switch');
    expect(button).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(button);
    await waitFor(() => {
      expect(mocks.subscribeToPush).toHaveBeenCalledTimes(2);
    });
  });

  /**
   * A 429 used to render the connection sentence, and the visit after it asked
   * again — which kept the sliding window full and made the refusal permanent.
   */
  it('names the rate limit instead of the connection, and stops auto-retrying', async () => {
    mocks.subscribeToPush.mockResolvedValue('rateLimited');
    render(<PushNotificationToggle onRequireAuth={() => {}} />);

    expect(await screen.findByText(/تجاوزتَ حدَّ محاولات/)).toBeInTheDocument();
    expect(screen.queryByText(/تحقَّق من اتِّصالك/)).not.toBeInTheDocument();
    expect(mocks.subscribeToPush).toHaveBeenCalledTimes(1);
  });

  it('shows the remembered refusal on the next visit without asking again', async () => {
    mocks.pushRetryKind.mockReturnValue('rateLimited');
    render(<PushNotificationToggle onRequireAuth={() => {}} />);

    expect(await screen.findByText(/تجاوزتَ حدَّ محاولات/)).toBeInTheDocument();
    expect(mocks.subscribeToPush).not.toHaveBeenCalled();
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });

  it('asks for a fresh session when the server answers 401', async () => {
    mocks.subscribeToPush.mockResolvedValue('unauthorized');
    render(<PushNotificationToggle onRequireAuth={() => {}} />);

    expect(await screen.findByText(/انتهت جلستك/)).toBeInTheDocument();
  });

  it('does not advertise enabled while the browser holds an unconfirmed subscription', async () => {
    installGlobals({ existing: true });
    mocks.isPushSubscriptionPendingSync.mockReturnValue(true);
    mocks.refreshSubscriptionLiveness.mockResolvedValue('unreachable');

    render(<PushNotificationToggle onRequireAuth={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/تعذَّر تفعيل الإشعارات/)).toBeInTheDocument();
    });
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });
});

describe('PushNotificationToggle inside the native shell', () => {
  beforeEach(() => {
    nativeMocks.isNativePushSupported.mockReturnValue(true);
  });

  it('never touches the browser push path', async () => {
    render(<PushNotificationToggle onRequireAuth={() => {}} />);

    const button = await screen.findByRole('switch');
    expect(button).toHaveAttribute('aria-checked', 'false');
    expect(nativeMocks.installNativePushHandlers).toHaveBeenCalledTimes(1);
    expect(nativeMocks.healNativePushRegistration).toHaveBeenCalledTimes(1);
    expect(mocks.subscribeToPush).not.toHaveBeenCalled();
  });

  it('registers the device token through the native transport', async () => {
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    const button = await screen.findByRole('switch');

    fireEvent.click(button);

    await waitFor(() => {
      expect(nativeMocks.registerNativePush).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('shows a failure message when native registration fails', async () => {
    nativeMocks.registerNativePush.mockResolvedValue('failed');
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    fireEvent.click(await screen.findByRole('switch'));

    await waitFor(() => {
      expect(screen.getByText(/تعذَّر تفعيل الإشعارات/)).toBeTruthy();
    });
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });

  it('shows the native blocked message when the permission is refused', async () => {
    nativeMocks.registerNativePush.mockResolvedValue('denied');
    render(<PushNotificationToggle onRequireAuth={() => {}} />);
    fireEvent.click(await screen.findByRole('switch'));

    await waitFor(() => {
      expect(screen.getByText(/إعدادات التطبيق/)).toBeTruthy();
    });
  });

  it('unregisters a device that already has a token', async () => {
    nativeMocks.hasNativePushToken.mockReturnValue(true);
    render(<PushNotificationToggle onRequireAuth={() => {}} />);

    const button = await screen.findByRole('switch');
    expect(button).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(button);

    await waitFor(() => {
      expect(nativeMocks.unregisterNativePush).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    });
  });
});

describe('PushNotificationToggle for a guest', () => {
  it('draws the account page gate instead of a switch that cannot work', async () => {
    session.user = null;
    const onRequireAuth = vi.fn();

    render(<PushNotificationToggle onRequireAuth={onRequireAuth} />);

    // No switch, and no subscribe attempt either: there is no account to attach a
    // device to, so the only answer the server has is 401.
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(mocks.subscribeToPush).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /إشعارات الجهاز/ }));

    expect(onRequireAuth).toHaveBeenCalledTimes(1);
  });
});
