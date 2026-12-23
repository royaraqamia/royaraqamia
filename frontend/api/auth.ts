import { ApiError, request } from '@/frontend/transport/http';
import { createClient } from '@/frontend/transport/supabase/client';
import { canOpenInSystemBrowser, openInSystemBrowser } from '@/frontend/shared/native-shell';
import { purgeServiceWorkerCaches } from '@/frontend/shared/cache-maintenance';
import {
  clearPersistedIdentity,
  identityUserId,
  readPersistedIdentity,
} from '@/frontend/shared/local-store/identity';
import { clearSnapshots } from '@/frontend/shared/local-store/snapshot';
import { clearBadgeCounts } from '@/frontend/shared/badge-counts-local';
import { clearCachedProfile } from '@/frontend/shared/session-profile-local';
import { publishReadCache } from '@/frontend/state/cached-read/channel';
import {
  isBundledRuntime,
  nativeAuthRestore,
  nativeAuthSignIn,
  nativeAuthSignInWithProvider,
  nativeAuthSignOut,
  subscribeToNativeAuth,
  type NativeAuthState,
} from '@/frontend/shared/native-auth';
import { safeRedirect } from '@/shared/safe-redirect';

import { unregisterNativePush } from '@/frontend/api/push-native';
import { releasePushSubscription } from '@/frontend/api/push';
import type { Session, User } from '@supabase/supabase-js';

export type { Session, User };

export type AuthActionResult = { message?: string } | null;

export type SessionChangeListener = (session: Session | null) => void;

/** A failed auth call that knows whether the request ever reached the server. */
export interface AuthFailure {
  ok: false;
  message: string;
  /**
   * True when `fetch` itself rejected. The forms name the connection instead of
   * showing a permission/credential error (ADR-0031, #368): the credentials may
   * be perfectly good — we simply could not ask.
   */
  offline: boolean;
}

function authFailure(error: unknown, fallback: string): AuthFailure {
  return {
    ok: false,
    message: error instanceof Error ? error.message : fallback,
    offline: error instanceof ApiError && error.isNetworkError,
  };
}

/**
 * The Supabase session shape the app's providers expect, built from the
 * shell's native state (#2509). The refresh token is deliberately blank: the
 * page never receives it, and native code is the only writer of the chain.
 */
function sessionFromNativeState(state: NativeAuthState): Session | null {
  if (!state.signedIn || !state.accessToken) return null;
  const user = (state.user ?? { id: state.userId ?? '' }) as unknown as User;
  if (!user.id) return null;
  return {
    access_token: state.accessToken,
    refresh_token: '',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: state.expiresAt || Math.floor(Date.now() / 1000) + 3600,
    user,
  } as Session;
}

export async function getSession(): Promise<Session | null> {
  if (isBundledRuntime()) {
    const restored = await nativeAuthRestore();
    if (!restored.ok) {
      throw new Error(restored.message ?? 'تعذّر استعادة الجلسة. تحقَّق من اتصالك ثم أعد المحاولة.');
    }
    return sessionFromNativeState(restored.state);
  }

  const client = await createClient();
  const {
    data: { session },
  } = await client.auth.getSession();
  return session;
}

export function subscribeToSessionChanges(listener: SessionChangeListener): () => void {
  if (isBundledRuntime()) {
    return subscribeToNativeAuth((state) => {
      listener(sessionFromNativeState(state));
    });
  }

  let unsubscribe: (() => void) | null = null;

  createClient()
    .then((client) => {
      const {
        data: { subscription },
      } = client.auth.onAuthStateChange((_event: string, session: Session | null) => {
        listener(session);
      });
      unsubscribe = () => subscription.unsubscribe();
    })
    .catch(() => {
      unsubscribe = () => {};
    });

  return () => {
    unsubscribe?.();
  };
}

/**
 * Delete the IME's local credential on every sign-out path (ADR-0220).
 *
 * This stays a direct bridge read rather than an import of `shared/keyboard`:
 * auth is in the shared chunk of every route, and a static import there lifts
 * the keyboard helper into pages that never show a keyboard row. The shipped
 * budget is measured per route and does not have a kilobyte to spare.
 */
function revokeKeyboardCredential(): void {
  type Bridge = { revokeRewriteCredential?: () => boolean };
  const bridge = (window as Window & { RoyShellKeyboard?: Bridge }).RoyShellKeyboard;
  try {
    bridge?.revokeRewriteCredential?.();
  } catch {
    // A browser has no keyboard bridge; there is nothing to revoke.
  }
}

/**
 * The chat attachment media session holds object URLs, not credentials, but a
 * shared device must not keep the leaving account's bytes in memory. Loaded on
 * demand so the auth chunk does not carry the chat media graph.
 */
async function clearChatAttachmentMediaSessions(): Promise<void> {
  try {
    const { clearAttachmentMediaSessions } =
      await import('@/frontend/api/chats/attachment-media-session');
    clearAttachmentMediaSessions();
  } catch {
    // A build without the chat surface has no in-memory media to clear.
  }
}

export async function signOutSession(): Promise<void> {
  // The identity leaving comes from the pointer before anything clears it, so
  // the native sensitive partition is addressed for the right account.
  const identity = readPersistedIdentity();
  // The IME's credential is deleted before the session ends (ADR-0220): it is
  // the only copy, and a keyboard resident in every app must not outlive consent.
  revokeKeyboardCredential();
  // Every sign-out path releases this browser's push registration while the
  // session still authorizes the DELETE; see `logout()`.
  await unregisterNativePush();
  await releasePushSubscription();
  if (isBundledRuntime()) {
    await nativeAuthSignOut();
  } else {
    const client = await createClient();
    await client.auth.signOut();
  }
  // A sign-out is a decision, not a failed check: the pointer to this account's
  // Local Store goes before the purge, so the next paint is the guest namespace
  // (#493). The rows stay on disk — there is no in-app control that deletes them
  // (ADR-0084), so clearing site data is the only way out.
  if (isBundledRuntime() && identity) {
    // The native session purges its partition on sign-out; repeat it through
    // the origin-restricted bridge so the page's completion never races ahead
    // of the sealed store's deletion.
    try {
      const { nativeClearSensitiveIdentity } =
        await import('@/frontend/state/cached-read/native-cache');
      await nativeClearSensitiveIdentity(identity);
    } catch {
      // A shell without the bridge keeps the web path; the session sign-out
      // already cleared what it could.
    }
    try {
      const { clearNativeLocalStoreIdentity } =
        await import('@/frontend/shared/local-store/native-adapter');
      await clearNativeLocalStoreIdentity(identity);
    } catch {
      // Same bridge-absence tolerance for the native Local Store partition.
    }
  }
  if (identity) {
    clearCachedProfile(identityUserId(identity));
    // The badges go with the profile: a count is not a credential, but a
    // shared device must not show the last account's numbers behind a guest.
    clearBadgeCounts(identityUserId(identity));
  }
  clearPersistedIdentity();
  // The last screens go with the pointer (#495): a snapshot is rows a list
  // rendered, so it would paint the account that just left on the next boot.
  clearSnapshots();
  await clearChatAttachmentMediaSessions();
  publishReadCache({ type: 'purge', identity });
  // Cache Storage is the one shared surface that could still answer with the
  // previous account's render. IndexedDB is not touched: the Local Store and
  // Outbox survive sign-out by design (ADR-0028).
  await purgeServiceWorkerCaches();
}

export async function logout(): Promise<void> {
  const identity = readPersistedIdentity();
  // Same deletion on the server-session path: no scoped token survives sign-out.
  revokeKeyboardCredential();
  // Drop this device's native push token and browser subscription while the
  // session still authorizes the calls, so the next person to use the device
  // does not inherit the notifications. Best-effort: never block a sign-out on
  // either.
  await unregisterNativePush();
  await releasePushSubscription();
  try {
    if (isBundledRuntime()) {
      const signedOut = await nativeAuthSignOut();
      if (!signedOut.ok) throw new Error('فشل تسجيل الخروج');
    } else {
      await request('/auth/api/logout', { method: 'POST' });
    }
  } catch {
    throw new Error('فشل تسجيل الخروج');
  }
  if (isBundledRuntime() && identity) {
    try {
      const { nativeClearSensitiveIdentity } =
        await import('@/frontend/state/cached-read/native-cache');
      await nativeClearSensitiveIdentity(identity);
    } catch {
      // Same bridge-absence tolerance as `signOutSession`.
    }
    try {
      const { clearNativeLocalStoreIdentity } =
        await import('@/frontend/shared/local-store/native-adapter');
      await clearNativeLocalStoreIdentity(identity);
    } catch {
      // Same bridge-absence tolerance as `signOutSession`.
    }
  }
  // The second sign-out path, and the one the account menu uses: forget the
  // account's partition before the redirect, or the boot on `/` paints the
  // rows of the account that just left (#493) — and every snapshot with it
  // (#495).
  if (identity) {
    clearCachedProfile(identityUserId(identity));
    clearBadgeCounts(identityUserId(identity));
  }
  clearPersistedIdentity();
  clearSnapshots();
  await clearChatAttachmentMediaSessions();
  publishReadCache({ type: 'purge', identity });
  // The session is gone server-side: drop account-bearing Cache Storage entries
  // before the redirect, while this document still controls the worker.
  await purgeServiceWorkerCaches();
  window.location.assign('/');
}

export async function login(data: {
  email: string;
  password: string;
  redirectTo: string | null;
  turnstileToken: string;
}): Promise<
  | { ok: true; redirectUrl: string }
  | { ok: true; needsOtp: true; redirectUrl: string }
  | AuthFailure
> {
  if (isBundledRuntime()) {
    const result = await nativeAuthSignIn(data.email, data.password);
    if (result.ok && result.state.signedIn) {
      return { ok: true, redirectUrl: safeRedirect(data.redirectTo) };
    }
    if (result.reason === 'refused') {
      return { ok: false, message: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.', offline: false };
    }
    if (result.reason === 'unreachable' || result.reason === 'unavailable') {
      return {
        ok: false,
        message: 'تعذّر الاتصال بالخادم. تحقّق من اتصالك ثم أعد المحاولة.',
        offline: true,
      };
    }
    return { ok: false, message: result.message ?? 'فشل تسجيل الدُّخول', offline: false };
  }

  try {
    const res = await request<{ redirectUrl: string; needsOtp?: boolean }>('/auth/api/login', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.needsOtp
      ? { ok: true, needsOtp: true, redirectUrl: res.redirectUrl }
      : { ok: true, redirectUrl: res.redirectUrl };
  } catch (error) {
    return authFailure(error, 'فشل تسجيل الدُّخول');
  }
}

export async function signup(data: {
  name: string;
  email: string;
  password: string;
  redirectTo: string | null;
  turnstileToken: string;
}): Promise<{ ok: true; redirectUrl: string } | AuthFailure> {
  try {
    const res = await request<{ redirectUrl: string }>('/auth/api/signup', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return { ok: true, redirectUrl: res.redirectUrl };
  } catch (error) {
    return authFailure(error, 'فشل إنشاء الحساب');
  }
}

export async function verifyOtp(data: {
  email: string;
  otp: string;
  redirectTo: string | null;
}): Promise<{ ok: true; redirectUrl: string } | AuthFailure> {
  try {
    const res = await request<{ redirectTo: string }>('/auth/api/verify-otp', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return { ok: true, redirectUrl: res.redirectTo };
  } catch (error) {
    return authFailure(error, 'فشل التحقق');
  }
}

export async function resendOtp(data: {
  email: string;
  turnstileToken: string;
}): Promise<{ ok: true; message: string } | AuthFailure> {
  try {
    const res = await request<{ message: string }>('/auth/api/resend-otp', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return { ok: true, message: res.message ?? '' };
  } catch (error) {
    return authFailure(error, 'فشل إعادة إرسال الرمز');
  }
}

export async function resetPassword(data: {
  email: string;
  redirectTo?: string | null;
  turnstileToken: string;
}): Promise<{ ok: true; message: string } | AuthFailure> {
  try {
    const res = await request<{ message: string }>('/auth/api/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: data.email,
        redirectTo: data.redirectTo ?? null,
        turnstileToken: data.turnstileToken,
      }),
    });
    return { ok: true, message: res.message ?? '' };
  } catch (error) {
    return authFailure(error, 'فشل إرسال رابط إعادة التَّعيين');
  }
}

export async function updatePassword(data: {
  password: string;
  confirmPassword: string;
  token: string;
  email: string;
  redirectTo: string | null;
}): Promise<{ ok: true; redirectUrl: string } | AuthFailure> {
  try {
    const res = await request<{ redirectUrl: string }>('/auth/api/update-password', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return { ok: true, redirectUrl: res.redirectUrl };
  } catch (error) {
    return authFailure(error, 'فشل تحديث كلمة المرور');
  }
}

export async function signInWithGoogle(redirectTo?: string): Promise<void> {
  if (isBundledRuntime()) {
    const result = await nativeAuthSignInWithProvider('google', redirectTo ?? null);
    if (!result.ok) {
      const message =
        result.reason === 'unreachable'
          ? 'لم نتمكَّن من الوصول إلى Google. تحقَّق من اتِّصالك ثم أعد المحاولة.'
          : 'حدث خطأ أثناء الاتِّصال بـ Google. يُرجَى المحاولة لاحقًا.';
      const error = new ApiError(message, result.reason === 'unreachable' ? undefined : 500);
      throw error;
    }
    return;
  }

  // The callback the server mints has to match the handoff this document can
  // actually perform: a `royar://` return is only useful when the Browser
  // plugin is here to open it. Asking for it on a document the bridge never
  // reached would strand the page on a scheme a WebView cannot navigate to.
  const nativeShell = canOpenInSystemBrowser();
  const res = await request<{ url: string }>('/auth/api/google', {
    method: 'POST',
    body: JSON.stringify({ redirectTo: redirectTo ?? undefined, nativeShell }),
  });

  // Google refuses to serve its consent screen to an embedded WebView
  // (`disallowed_useragent`), so inside the Android shell the handoff goes to
  // the system browser. Returning from it is the app's job — see
  // NATIVE_AUTH_CALLBACK_URL. On the web this is the plain navigation it always
  // was.
  if (nativeShell && (await openInSystemBrowser(res.url))) return;

  window.location.assign(res.url);
}
