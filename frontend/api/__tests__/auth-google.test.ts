import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  canOpenInSystemBrowser: vi.fn(),
  openInSystemBrowser: vi.fn(),
  assign: vi.fn(),
}));

vi.mock('@/frontend/transport/http', () => ({
  request: mocks.request,
  ApiError: class ApiError extends Error {},
}));
vi.mock('@/frontend/shared/native-shell', () => ({
  canOpenInSystemBrowser: mocks.canOpenInSystemBrowser,
  openInSystemBrowser: mocks.openInSystemBrowser,
}));
vi.mock('@/frontend/transport/supabase/client', () => ({ createClient: vi.fn() }));
vi.mock('@/frontend/api/push', () => ({ releasePushSubscription: vi.fn() }));
vi.mock('@/frontend/api/push-native', () => ({ unregisterNativePush: vi.fn() }));
vi.mock('@/frontend/shared/cache-maintenance', () => ({ purgeServiceWorkerCaches: vi.fn() }));
vi.mock('@/frontend/shared/local-store/identity', () => ({ clearPersistedIdentity: vi.fn() }));
vi.mock('@/frontend/shared/local-store/snapshot', () => ({ clearSnapshots: vi.fn() }));

import { signInWithGoogle } from '../auth';

const AUTHORIZE = 'https://supabase.example/auth/v1/authorize';
const locationDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'location');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue({ url: AUTHORIZE });
  mocks.openInSystemBrowser.mockResolvedValue(true);
  Object.defineProperty(globalThis, 'location', {
    value: { assign: mocks.assign },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  if (locationDescriptor) {
    Object.defineProperty(globalThis, 'location', locationDescriptor);
  }
});

describe('signInWithGoogle', () => {
  it('asks for the site callback on the web and navigates there', async () => {
    mocks.canOpenInSystemBrowser.mockReturnValue(false);

    await signInWithGoogle();

    expect(mocks.request).toHaveBeenCalledWith('/auth/api/google', {
      method: 'POST',
      body: JSON.stringify({ nativeShell: false }),
    });
    expect(mocks.openInSystemBrowser).not.toHaveBeenCalled();
    expect(mocks.assign).toHaveBeenCalledWith(AUTHORIZE);
  });

  it('asks for the app callback when the system browser can open it', async () => {
    mocks.canOpenInSystemBrowser.mockReturnValue(true);

    await signInWithGoogle();

    expect(mocks.request).toHaveBeenCalledWith('/auth/api/google', {
      method: 'POST',
      body: JSON.stringify({ nativeShell: true }),
    });
    expect(mocks.openInSystemBrowser).toHaveBeenCalledWith(AUTHORIZE);
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it('falls back to navigation when the system browser handoff fails', async () => {
    mocks.canOpenInSystemBrowser.mockReturnValue(true);
    mocks.openInSystemBrowser.mockResolvedValue(false);

    await signInWithGoogle();

    expect(mocks.request).toHaveBeenCalledWith('/auth/api/google', {
      method: 'POST',
      body: JSON.stringify({ nativeShell: true }),
    });
    expect(mocks.assign).toHaveBeenCalledWith(AUTHORIZE);
  });
});
