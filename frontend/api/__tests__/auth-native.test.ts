import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetNativeAuthForTests } from '@/frontend/shared/native-auth';

const SIGNED_IN = {
  ok: true,
  state: {
    signedIn: true,
    accessToken: 'access-1',
    expiresAt: 2_000,
    generation: 1,
    userId: 'u-1',
    user: { id: 'u-1', email: 'a@example.com' },
  },
};

function installBridge(answer: (method: string, payload: Record<string, unknown>) => unknown) {
  const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
  (globalThis as { RoyShellAuth?: unknown }).RoyShellAuth = {
    state: () =>
      JSON.stringify({
        signedIn: false,
      }),
    call: (id: string, method: string, payload: string) => {
      calls.push({ method, payload: JSON.parse(payload) as Record<string, unknown> });
      const result = answer(method, JSON.parse(payload) as Record<string, unknown>);
      queueMicrotask(() => {
        (
          globalThis as { __royaAuthCallback?: (id: string, raw: string) => void }
        ).__royaAuthCallback?.(id, JSON.stringify(result));
      });
    },
  };
  return calls;
}

beforeEach(() => {
  resetNativeAuthForTests();
  vi.stubGlobal('location', { origin: 'https://localhost' });
});

afterEach(() => {
  resetNativeAuthForTests();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, 'RoyShellAuth');
});

describe('the bundled auth actions (#2509)', () => {
  it('runs the password grant through the native bridge and returns a safe redirect', async () => {
    const calls = installBridge(() => SIGNED_IN);
    const { login } = await import('@/frontend/api/auth');

    const result = await login({
      email: 'a@example.com',
      password: 'secret',
      redirectTo: '/account',
      turnstileToken: '',
    });

    expect(result).toEqual({ ok: true, redirectUrl: '/account' });
    expect(calls).toEqual([
      {
        method: 'signIn',
        payload: { email: 'a@example.com', password: 'secret' },
      },
    ]);
  });

  it('maps a refused password grant to the sign-in sentence', async () => {
    installBridge(() => ({ ok: false, reason: 'refused', state: { signedIn: false } }));
    const { login } = await import('@/frontend/api/auth');

    const result = await login({
      email: 'a@example.com',
      password: 'wrong',
      redirectTo: null,
      turnstileToken: '',
    });

    expect(result).toMatchObject({ ok: false, offline: false });
    expect(result.ok === false && result.message).toContain('البريد الإلكتروني');
  });

  it('starts the provider flow in the Custom Tab', async () => {
    const calls = installBridge(() => ({
      ok: true,
      pending: true,
      state: { signedIn: false },
      redirectTo: '/community',
    }));
    const { signInWithGoogle } = await import('@/frontend/api/auth');

    await signInWithGoogle('/community');

    expect(calls).toEqual([
      {
        method: 'provider',
        payload: { provider: 'google', redirectTo: '/community' },
      },
    ]);
  });

  it('restores the session into the Supabase session shape', async () => {
    installBridge(() => SIGNED_IN);
    const { getSession } = await import('@/frontend/api/auth');

    const session = await getSession();

    expect(session?.access_token).toBe('access-1');
    expect(session?.user.id).toBe('u-1');
    expect(session?.refresh_token).toBe('');
  });
});
