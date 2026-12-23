/**
 * The bundled document's auth seam (phase 7, #2509).
 *
 * The bundle runs on `https://localhost`, which has no site cookie jar, so the
 * web's `@supabase/ssr` session cannot exist here. The shell holds the session
 * instead: a password grant minted natively, the access token in memory, the
 * refresh token sealed with the Android Keystore, and a provider flow that
 * leaves for a Custom Tab and returns on `royar://auth`.
 *
 * The native side is a plain `addJavascriptInterface` object (`RoyShellAuth`),
 * the same shape as the other shell bridges: the Capacitor bridge is not what a
 * launch can assume. `call()` carries one asynchronous request and native code
 * invokes `window.__royaAuthCallback(id, json)` when it answers, so the page
 * never blocks the WebView bridge thread on a network round trip.
 *
 * The access token crosses into this module's memory because every fetch the
 * bundle makes needs it as a Bearer header. Nothing here writes the refresh
 * token to JavaScript storage: it never leaves native code.
 */

import { isBundledOrigin } from '@/shared/contracts/app-native';

export interface NativeAuthUser {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface NativeAuthState {
  signedIn: boolean;
  accessToken: string | null;
  expiresAt: number;
  generation: number;
  userId: string | null;
  user: NativeAuthUser | null;
}

export const EMPTY_NATIVE_AUTH_STATE: NativeAuthState = {
  signedIn: false,
  accessToken: null,
  expiresAt: 0,
  generation: 0,
  userId: null,
  user: null,
};

export type NativeAuthReason = 'refused' | 'unreachable' | 'unavailable' | 'failed' | 'signed-out';

export interface NativeAuthResult {
  ok: boolean;
  state: NativeAuthState;
  reason?: NativeAuthReason;
  message?: string;
  pending?: boolean;
  redirectTo?: string | null;
}

interface NativeAuthBridge {
  state?: () => string;
  call?: (id: string, method: string, payload: string) => void;
}

interface RawState {
  signedIn?: unknown;
  accessToken?: unknown;
  expiresAt?: unknown;
  generation?: unknown;
  userId?: unknown;
  user?: unknown;
}

interface RawResult {
  ok?: unknown;
  state?: unknown;
  reason?: unknown;
  message?: unknown;
  pending?: unknown;
  redirectTo?: unknown;
}

function bridge(): NativeAuthBridge | undefined {
  const candidate = (globalThis as { RoyShellAuth?: NativeAuthBridge }).RoyShellAuth;
  return typeof candidate === 'object' && candidate !== null ? candidate : undefined;
}

/** Whether the shell auth bridge is present. False in a browser and in tests unless stubbed. */
export function hasNativeAuthBridge(): boolean {
  return bridge() !== undefined;
}

/** Whether this document is the bundle's own origin. */
export function isBundledRuntime(
  origin: string | undefined = typeof location === 'undefined' ? undefined : location.origin
): boolean {
  return isBundledOrigin(origin);
}

function parseState(raw: unknown): NativeAuthState {
  if (typeof raw !== 'object' || raw === null) return { ...EMPTY_NATIVE_AUTH_STATE };
  const value = raw as RawState;
  const accessToken =
    typeof value.accessToken === 'string' && value.accessToken ? value.accessToken : null;
  const signedIn = value.signedIn === true && accessToken !== null;
  if (!signedIn) return { ...EMPTY_NATIVE_AUTH_STATE };

  const user =
    typeof value.user === 'object' && value.user !== null ? (value.user as NativeAuthUser) : null;
  const userId =
    typeof value.userId === 'string' && value.userId
      ? value.userId
      : typeof user?.id === 'string'
        ? user.id
        : null;

  return {
    signedIn: true,
    accessToken,
    expiresAt:
      typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt) ? value.expiresAt : 0,
    generation:
      typeof value.generation === 'number' && Number.isFinite(value.generation)
        ? value.generation
        : 0,
    userId,
    user: user ?? (userId ? { id: userId } : null),
  };
}

function parseResult(raw: string): NativeAuthResult {
  let body: RawResult;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { ok: false, state: { ...EMPTY_NATIVE_AUTH_STATE }, reason: 'failed' };
    }
    body = parsed as RawResult;
  } catch {
    return { ok: false, state: { ...EMPTY_NATIVE_AUTH_STATE }, reason: 'failed' };
  }

  const state = parseState(body.state);
  const reason =
    body.reason === 'refused' ||
    body.reason === 'unreachable' ||
    body.reason === 'unavailable' ||
    body.reason === 'failed' ||
    body.reason === 'signed-out'
      ? body.reason
      : body.ok === true
        ? undefined
        : 'failed';

  return {
    ok: body.ok === true,
    state,
    ...(reason ? { reason } : {}),
    ...(typeof body.message === 'string' ? { message: body.message } : {}),
    ...(body.pending === true ? { pending: true } : {}),
    ...(typeof body.redirectTo === 'string' || body.redirectTo === null
      ? { redirectTo: body.redirectTo as string | null }
      : {}),
  };
}

let currentState: NativeAuthState = { ...EMPTY_NATIVE_AUTH_STATE };
const listeners = new Set<(state: NativeAuthState) => void>();
let requestSequence = 0;
const caches = new Map<string, (raw: string) => void>();
let restoreInFlight: Promise<NativeAuthResult> | null = null;
let refreshInFlight: Promise<NativeAuthResult> | null = null;

function sameState(left: NativeAuthState, right: NativeAuthState): boolean {
  return (
    left.signedIn === right.signedIn &&
    left.accessToken === right.accessToken &&
    left.expiresAt === right.expiresAt &&
    left.generation === right.generation &&
    left.userId === right.userId
  );
}

function publish(state: NativeAuthState): void {
  const changed = !sameState(currentState, state);
  currentState = state;
  if (!changed) return;
  for (const listener of listeners) listener(currentState);
}

/** Installs the callback native code invokes. Idempotent, and safe in a browser. */
function installCallbacks(): void {
  const holder = globalThis as {
    __royaAuthCallback?: (id: string, raw: string) => void;
    __royaAuthStateChanged?: (raw: string) => void;
  };
  if (typeof holder.__royaAuthCallback !== 'function') {
    holder.__royaAuthCallback = (id: string, raw: string) => {
      const resolve = caches.get(id);
      if (!resolve) return;
      caches.delete(id);
      resolve(typeof raw === 'string' ? raw : '');
    };
  }
  if (typeof holder.__royaAuthStateChanged !== 'function') {
    holder.__royaAuthStateChanged = (raw: string) => {
      try {
        publish(parseState(JSON.parse(raw)));
      } catch {
        // A malformed native event is not a session; keep the one we have.
      }
    };
  }
}

/** The auth state native code currently holds, read synchronously from memory. */
export function nativeAuthState(): NativeAuthState {
  const bridgeObject = bridge();
  if (!bridgeObject?.state) return currentState;
  try {
    const parsed = parseState(JSON.parse(bridgeObject.state()));
    if (!sameState(parsed, currentState)) publish(parsed);
    return parsed;
  } catch {
    return currentState;
  }
}

/** The access token for a Bearer header, or null when signed out. */
export function nativeAuthAccessToken(): string | null {
  const state = nativeAuthState();
  return state.signedIn ? state.accessToken : null;
}

export function nativeAuthGeneration(): number {
  return nativeAuthState().generation;
}

/** Current cached state without crossing the bridge. */
export function cachedNativeAuthState(): NativeAuthState {
  return currentState;
}

function callNative(
  method: string,
  payload: Record<string, unknown> = {}
): Promise<NativeAuthResult> {
  const bridgeObject = bridge();
  if (!bridgeObject?.call) {
    return Promise.resolve({
      ok: false,
      state: { ...EMPTY_NATIVE_AUTH_STATE },
      reason: 'unavailable',
    });
  }

  installCallbacks();
  const id = `roya-auth-${++requestSequence}`;
  return new Promise<NativeAuthResult>((resolve) => {
    caches.set(id, (raw) => {
      const result = parseResult(raw);
      // A failed restore can carry an expired snapshot (reason `unreachable`);
      // that is not a live session and must not paint the document as online.
      // Only a successful operation publishes signed-in state, while a refusal
      // or sign-out clears the cached state.
      if (result.ok) publish(result.state);
      else if (result.reason === 'refused' || result.reason === 'signed-out') {
        publish({ ...EMPTY_NATIVE_AUTH_STATE });
      }
      resolve(result);
    });
    try {
      // Call on the bridge object itself: extracting the method loses its
      // receiver, and Android WebView refuses a Java bridge method invoked on a
      // non-injected object ("Illegal invocation").
      bridgeObject.call!(id, method, JSON.stringify(payload));
    } catch {
      caches.delete(id);
      resolve({
        ok: false,
        state: { ...EMPTY_NATIVE_AUTH_STATE },
        reason: 'failed',
      });
    }
  });
}

/** Signs in from the stored Keystore refresh token on launch, or adopts the live token. */
export function nativeAuthRestore(): Promise<NativeAuthResult> {
  if (restoreInFlight) return restoreInFlight;
  restoreInFlight = callNative('restore').finally(() => {
    restoreInFlight = null;
  });
  return restoreInFlight;
}

/**
 * Renews the access token once across every concurrent caller.
 *
 * `seenGeneration` is the generation the request was sent under. Native code
 * applies the same rule as `Session.renew`: if another caller already rotated
 * the chain, this returns the newer token without spending the refresh token
 * again. The returned promise is shared by concurrent 401 handlers here too.
 */
export function nativeAuthRefresh(seenGeneration?: number): Promise<NativeAuthResult> {
  if (refreshInFlight) return refreshInFlight;
  const generation = seenGeneration ?? nativeAuthGeneration();
  refreshInFlight = callNative('refresh', { seenGeneration: generation }).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Password grant, minted natively. */
export function nativeAuthSignIn(email: string, password: string): Promise<NativeAuthResult> {
  return callNative('signIn', { email, password });
}

/** Starts a provider flow in the Custom Tab, returning on `royar://auth`. */
export function nativeAuthSignInWithProvider(
  provider: string,
  redirectTo: string | null
): Promise<NativeAuthResult> {
  return callNative('provider', { provider, redirectTo });
}

export function nativeAuthSignOut(): Promise<NativeAuthResult> {
  return callNative('signOut');
}

/** Subscribes to session changes the bridge reports (sign-in, refresh, sign-out). */
export function subscribeToNativeAuth(listener: (state: NativeAuthState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drops any cached memory session; tests and a hard reset use it. */
export function resetNativeAuthForTests(): void {
  currentState = { ...EMPTY_NATIVE_AUTH_STATE };
  caches.clear();
  restoreInFlight = null;
  refreshInFlight = null;
  listeners.clear();
}
