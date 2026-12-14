import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '@/frontend/shared/constants';
import { isSessionCookieName } from '@/shared/session-cookie';
import {
  nativeAuthRefresh,
  nativeAuthRestore,
  nativeAuthState,
  hasNativeAuthBridge,
  isBundledRuntime,
} from '@/frontend/shared/native-auth';

/**
 * How long the Realtime socket outlives the last channel on it (ADR-0169).
 *
 * The connection is the tab's, not a screen's. The library tears the socket
 * down as soon as its channel set empties, and its drain window is what a
 * screen-to-screen move races against: leaving the chats list for a thread
 * removes the last channel and, with the default window, starts a fresh
 * handshake for the thread. A tab keeps one socket for as long as a member
 * could plausibly come back to chat, and the bound only keeps the timer inside
 * what a browser can hold — it is not a promise to close it.
 */
export const REALTIME_TAB_IDLE_MS = 24 * 60 * 60 * 1000;

const TOKEN_REFRESH_MARGIN_SECONDS = 30;

let clientPromise: Promise<SupabaseClient> | null = null;

/**
 * The token for a bundled Supabase request (#2509).
 *
 * The client has no cookie session to keep alive, so it asks the shell for the
 * in-memory access token and renews it through the same single-flight refresh
 * the REST transport uses when it is near expiry. On a cold document the first
 * call restores the Keystore refresh token.
 */
async function bundledAccessToken(): Promise<string | null> {
  let state = nativeAuthState();
  if (!state.signedIn || !state.accessToken) {
    const restored = await nativeAuthRestore();
    state = restored.state;
    if (!state.signedIn || !state.accessToken) return null;
  }

  const expiresInMs = state.expiresAt * 1000 - Date.now();
  if (state.expiresAt > 0 && expiresInMs <= TOKEN_REFRESH_MARGIN_SECONDS * 1000) {
    const refreshed = await nativeAuthRefresh(state.generation);
    if (refreshed.ok && refreshed.state.signedIn && refreshed.state.accessToken) {
      return refreshed.state.accessToken;
    }
  }

  return state.accessToken;
}

/**
 * Wraps the Supabase client's fetch so a 401 renews once and replays the
 * request with the new header. The access token stays in native memory and is
 * never persisted by this client.
 */
async function bundledSupabaseFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const generation = nativeAuthState().generation;
  let response = await fetch(input, init);
  if (response.status !== 401) return response;

  const refreshed = await nativeAuthRefresh(generation);
  if (!refreshed.ok || !refreshed.state.accessToken) return response;

  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${refreshed.state.accessToken}`);
  response = await fetch(input, { ...init, headers });
  return response;
}

async function bundledClient(): Promise<SupabaseClient> {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: { disconnectOnEmptyChannelsAfterMs: REALTIME_TAB_IDLE_MS },
    accessToken: bundledAccessToken,
    global: { fetch: bundledSupabaseFetch },
  }) as unknown as SupabaseClient;
}

export function createClient(): Promise<SupabaseClient> {
  if (clientPromise) return clientPromise;
  if (isBundledRuntime()) {
    clientPromise = bundledClient();
    return clientPromise;
  }
  clientPromise = import('@supabase/ssr').then(({ createBrowserClient }) =>
    createBrowserClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      isSingleton: false,
      realtime: { disconnectOnEmptyChannelsAfterMs: REALTIME_TAB_IDLE_MS },
    })
  );
  return clientPromise;
}

export function hasBrowserSessionToken(): boolean {
  if (isBundledRuntime()) return hasNativeAuthBridge() && nativeAuthState().signedIn;
  if (typeof document === 'undefined') return false;
  return document.cookie
    .split(';')
    .map((cookie) => cookie.trim().split('=')[0] ?? '')
    .some((name) => isSessionCookieName(name));
}
