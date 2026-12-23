import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  cachedNativeAuthState,
  nativeAuthAccessToken,
  nativeAuthRefresh,
  nativeAuthRestore,
  nativeAuthSignIn,
  nativeAuthSignOut,
  nativeAuthState,
  resetNativeAuthForTests,
  subscribeToNativeAuth,
} from '@/frontend/shared/native-auth';

interface Call {
  id: string;
  method: string;
  payload: Record<string, unknown>;
}

type Responder = (call: Call) => unknown;

function installBridge(responder: Responder, initial: unknown = { signedIn: false }) {
  const calls: Call[] = [];
  let state = initial;
  const callback = (id: string, result: unknown) => {
    const fn = (
      globalThis as {
        __royaAuthCallback?: (id: string, raw: string) => void;
      }
    ).__royaAuthCallback;
    fn?.(id, typeof result === 'string' ? result : JSON.stringify(result));
  };

  const bridge = {
    state: () => JSON.stringify(state),
    call: function (this: unknown, id: string, method: string, payload: string) {
      // Android WebView rejects a Java bridge method invoked on a receiver
      // other than the injected object ("Illegal invocation").
      if (this !== bridge) throw new TypeError('Illegal invocation');
      const call = { id, method, payload: JSON.parse(payload) as Record<string, unknown> };
      calls.push(call);
      const apply = (resolved: unknown) => {
        if (
          typeof resolved === 'object' &&
          resolved !== null &&
          typeof (resolved as { state?: unknown }).state === 'object'
        ) {
          state = (resolved as { state: unknown }).state;
        }
        callback(id, resolved);
      };
      const answer = responder(call);
      if (answer instanceof Promise) {
        void answer.then(apply);
      } else {
        apply(answer);
      }
    },
  };
  (globalThis as { RoyShellAuth?: unknown }).RoyShellAuth = bridge;

  return {
    calls,
    setState(next: unknown) {
      state = next;
    },
  };
}

const SIGNED_IN_STATE = {
  signedIn: true,
  accessToken: 'access-1',
  expiresAt: 2_000,
  generation: 1,
  userId: 'u-1',
  user: { id: 'u-1', email: 'a@example.com' },
};

beforeEach(() => {
  resetNativeAuthForTests();
});

afterEach(() => {
  resetNativeAuthForTests();
  Reflect.deleteProperty(globalThis, 'RoyShellAuth');
});

describe('the native auth seam', () => {
  it('restores the session from the bridge and publishes it', async () => {
    const bridge = installBridge(() => ({ ok: true, state: SIGNED_IN_STATE }));
    const seen: string[] = [];
    subscribeToNativeAuth((state) => seen.push(state.userId ?? 'none'));

    const result = await nativeAuthRestore();

    expect(bridge.calls.map((call) => call.method)).toEqual(['restore']);
    expect(result.ok).toBe(true);
    expect(result.state.accessToken).toBe('access-1');
    expect(nativeAuthAccessToken()).toBe('access-1');
    expect(cachedNativeAuthState().userId).toBe('u-1');
    expect(seen).toEqual(['u-1']);
  });

  it('reads the in-memory state synchronously without a call', () => {
    installBridge(() => ({ ok: true, state: SIGNED_IN_STATE }), SIGNED_IN_STATE);

    expect(nativeAuthState().signedIn).toBe(true);
    expect(nativeAuthAccessToken()).toBe('access-1');
  });

  it('shares one refresh across concurrent 401 callers', async () => {
    const bridge = installBridge(() =>
      Promise.resolve({
        ok: true,
        state: { ...SIGNED_IN_STATE, accessToken: 'access-2', generation: 2 },
      })
    );

    const [first, second, third] = await Promise.all([
      nativeAuthRefresh(1),
      nativeAuthRefresh(1),
      nativeAuthRefresh(1),
    ]);

    expect(first.state.accessToken).toBe('access-2');
    expect(second.state.accessToken).toBe('access-2');
    expect(third.state.accessToken).toBe('access-2');
    expect(bridge.calls.filter((call) => call.method === 'refresh')).toHaveLength(1);
  });

  it('signs in with the password grant and reports the session', async () => {
    installBridge((call) =>
      call.method === 'signIn'
        ? { ok: true, state: SIGNED_IN_STATE }
        : { ok: true, state: { signedIn: false } }
    );

    const result = await nativeAuthSignIn('a@example.com', 'secret');

    expect(result.ok).toBe(true);
    expect(result.state.userId).toBe('u-1');
    expect(cachedNativeAuthState().signedIn).toBe(true);
  });

  it('clears the cached session on sign-out', async () => {
    installBridge((call) =>
      call.method === 'signOut'
        ? { ok: true, state: { signedIn: false } }
        : { ok: true, state: SIGNED_IN_STATE }
    );
    await nativeAuthRestore();

    const result = await nativeAuthSignOut();

    expect(result.ok).toBe(true);
    expect(cachedNativeAuthState().signedIn).toBe(false);
    expect(nativeAuthAccessToken()).toBeNull();
  });

  it('reports unavailable when no bridge exists', async () => {
    const result = await nativeAuthRestore();

    expect(result).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(nativeAuthAccessToken()).toBeNull();
  });

  it('keeps the cached session when a refresh was unreachable', async () => {
    installBridge((call) =>
      call.method === 'refresh'
        ? {
            ok: false,
            reason: 'unreachable',
            state: SIGNED_IN_STATE,
          }
        : { ok: true, state: SIGNED_IN_STATE }
    );
    await nativeAuthRestore();

    const result = await nativeAuthRefresh(1);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('unreachable');
    expect(cachedNativeAuthState().accessToken).toBe('access-1');
  });

  it('does not publish an expired snapshot when restore reports it unreachable', async () => {
    installBridge(() => ({
      ok: false,
      reason: 'unreachable',
      state: { signedIn: false, accessToken: null, expiresAt: 0, generation: 0, userId: null },
    }));
    const seen: string[] = [];
    subscribeToNativeAuth((state) => seen.push(state.userId ?? 'none'));

    const result = await nativeAuthRestore();

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('unreachable');
    expect(nativeAuthAccessToken()).toBeNull();
    expect(cachedNativeAuthState().signedIn).toBe(false);
    expect(seen).toEqual([]);
  });

  it('accepts a fresh session pushed by the native coordinator', async () => {
    const bridge = installBridge(() => ({ ok: true, state: { signedIn: false } }));
    const seen: string[] = [];
    subscribeToNativeAuth((state) => seen.push(state.userId ?? 'none'));
    await nativeAuthRestore();
    bridge.setState(SIGNED_IN_STATE);

    (
      globalThis as {
        __royaAuthStateChanged?: (raw: string) => void;
      }
    ).__royaAuthStateChanged?.(JSON.stringify(SIGNED_IN_STATE));

    expect(nativeAuthAccessToken()).toBe('access-1');
    expect(cachedNativeAuthState().userId).toBe('u-1');
    expect(seen).toEqual(['u-1']);
  });

  it('does not let a malformed callback throw', async () => {
    installBridge(() => 'not json');

    await expect(nativeAuthRestore()).resolves.toMatchObject({ ok: false, reason: 'failed' });
  });
});
