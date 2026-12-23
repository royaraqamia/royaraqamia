'use client';

import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useCallback,
  useRef,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { hasBrowserSessionToken } from '@/frontend/transport/supabase/client';
import { warmRealtimeSocket } from '@/frontend/transport/supabase/warm';
import { isBundledRuntime } from '@/frontend/shared/native-auth';
import { runBundleOutboxDrain } from '@/frontend/shared/local-store/bundle-drain-client';
import { purgeServiceWorkerCaches } from '@/frontend/shared/cache-maintenance';
import { refreshPlanLimits, clearPlanLimits } from '@/frontend/shared/plans/plan-limits';
import {
  GUEST_IDENTITY,
  clearPersistedIdentity,
  identityUserId,
  persistIdentity,
  readPersistedIdentity,
  subscribeToPersistedIdentity,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import { clearSnapshots } from '@/frontend/shared/local-store/snapshot';
import { publishReadCache } from '@/frontend/state/cached-read/channel';
import { clearBadgeCounts } from '@/frontend/shared/badge-counts-local';
import {
  clearCachedProfile,
  parseCachedProfile,
  patchCachedProfile,
  readCachedProfileRaw,
  toCachedProfile,
  writeCachedAssistantIdentity,
  writeCachedProfile,
} from '@/frontend/shared/session-profile-local';
import { setActiveDateCalendar } from '@/frontend/shared/date-calendar-active';
import { sessionInitialState, sessionReducer } from '@/frontend/state/session-provider.reducer';
import {
  ASSISTANT_DEFAULT_NAME,
  type AssistantVoice,
} from '@/shared/contracts/assistant-identity-constants';
import type { DateCalendar } from '@/shared/date-calendar';
import type { Session, User } from '@supabase/supabase-js';

// Auth machinery is loaded lazily so the auth wrapper module stays out of the
// initial JS graph of every route; the runtime flow (cookie check → load) is
// identical to before.
type AuthApi = typeof import('@/frontend/api/auth');

interface SessionContextType {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  isAdmin: boolean;
  /** Display name from the user's profile row, or null when unavailable. */
  profileName: string | null;
  /** Account email from the live session or the device's cached profile. */
  profileEmail: string | null;
  /** Avatar URL from the user's profile row, or null when unavailable. */
  profileAvatarUrl: string | null;
  /** Public handle from the user's profile row, or null when unavailable. */
  profileUsername: string | null;
  /** Public-profile bio from the user's profile row, or null when unavailable. */
  profileBio: string | null;
  /** The member's own presence wording, or null until they choose one. */
  profileGender: 'masculine' | 'feminine' | null;
  /** The calendar every surface reads; the shipped default for a guest. */
  dateCalendar: DateCalendar;
  /**
   * The Chats tab's badge, from the same boot read as the profile (#2393), or
   * `null` when that read carried none.
   */
  chatUnread: { messages: number; conversations: number } | null;
  /**
   * The bell's unread alerts badge, from the same boot read as the profile
   * (#2627), or `null` when that read carried none.
   */
  notificationsUnread: number | null;
  /** Whether a live, server-confirmed session exists. */
  hasLiveSession: boolean;
  /**
   * True when the device remembers an account but this boot could not confirm
   * its session: cached rows still paint read-only, never as a guest.
   */
  isUnconfirmed: boolean;
  /** The account the boot read answered for, or `null` before it answers. */
  chatUnreadFor: string | null;
  /**
   * The account the boot read answered for, or `null` before it answers. The
   * bell's badge waits for this rather than issuing its own mount read (#2627).
   */
  notificationsUnreadFor: string | null;
  /** Persist the choice, then publish it to every formatter on this client. */
  chooseDateCalendar: (calendar: DateCalendar) => Promise<void>;
  /**
   * The name the member gave their assistant, resolved to the deployment default
   * (ADR-0229). Every label that names the assistant reads this one string.
   */
  assistantName: string;
  /** How the assistant is addressed; the site's copy follows it where it must. */
  assistantVoice: AssistantVoice;
  /** The member's uploaded face, or null for the orb. */
  assistantAvatarUrl: string | null;
  signOut: () => Promise<void>;
  /** Re-read the profile row after an edit so the UI reflects it immediately. */
  refreshProfile: () => Promise<void>;
  /** Re-read the assistant identity after an edit so every label follows it. */
  refreshAssistantIdentity: () => Promise<void>;
}

const SessionContext = createContext<SessionContextType>({
  user: null,
  session: null,
  isLoading: true,
  isAdmin: false,
  profileName: null,
  profileEmail: null,
  profileAvatarUrl: null,
  profileUsername: null,
  profileBio: null,
  profileGender: null,
  dateCalendar: 'hijri',
  chatUnread: null,
  notificationsUnread: null,
  chatUnreadFor: null,
  notificationsUnreadFor: null,
  hasLiveSession: false,
  isUnconfirmed: false,
  chooseDateCalendar: async () => {},
  assistantName: ASSISTANT_DEFAULT_NAME,
  assistantVoice: 'feminine',
  assistantAvatarUrl: null,
  signOut: async () => {},
  refreshProfile: async () => {},
  refreshAssistantIdentity: async () => {},
});

export function useSession() {
  return useContext(SessionContext);
}

/**
 * The cached profile is written only by this provider, so a cross-tab
 * subscription would be bytes the shell pays for on every route without a
 * reader. A second tab reconciles on its next mount through `/api/me`.
 */
const NO_SUBSCRIBE = () => () => {};

const AUTH_PATHS = [
  '/auth/login',
  '/auth/signup',
  '/auth/verify-otp',
  '/auth/reset-password',
  '/auth/update-password',
];

/**
 * Records the identity a session check just resolved, so the next boot can open
 * that Local Store before this work runs again (#493).
 *
 * A "nobody" answer does **not** overwrite a remembered account: an expired
 * session, or a cookie the browser dropped, is not a sign-out, and the products
 * keep painting the last-known rows read-only rather than swapping the guest
 * namespace in under them (ADR-0031). Sign-out is the decision that clears the
 * pointer, and both of its paths do so explicitly — `signOutSession()`,
 * `logout()`, and the expiry branch below.
 */
function rememberResolvedIdentity(user: User | null): void {
  if (user?.id) {
    persistIdentity(userIdentity(user.id));
    return;
  }
  if (readPersistedIdentity() === null) persistIdentity(GUEST_IDENTITY);
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(sessionReducer, undefined, sessionInitialState);
  const pathname = usePathname();
  const router = useRouter();
  const prevSessionRef = useRef<Session | null>(null);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    const bundled = isBundledRuntime();
    let onOnline: (() => void) | null = null;
    let onVisible: (() => void) | null = null;

    if (!bundled && !hasBrowserSessionToken()) {
      // No cookie: the browser is not holding a session at all. Nothing to
      // check, so the boot identity is already the answer.
      rememberResolvedIdentity(null);
      dispatch({ type: 'sessionAbsent' });
      return;
    }

    void import('@/frontend/api/auth')
      .then(({ getSession, subscribeToSessionChanges }) => {
        if (!active) return;

        const resolve = () => {
          getSession()
            .then((session) => {
              if (!active) return;
              dispatch({ type: 'resolved', session });
              prevSessionRef.current = session;
              rememberResolvedIdentity(session?.user ?? null);
            })
            .catch(() => {
              // A check that could not answer is not a sign-out: leave the
              // remembered identity alone so its rows stay on screen (ADR-0031),
              // and stop reporting "still loading" so nothing waits on it.
              if (active) dispatch({ type: 'loadFailed' });
            });
        };

        // Subscribe before the boot check: the native coordinator now pushes
        // fresh state changes, and a rotation that lands while `restore()` is in
        // flight must not be missed between the check and the subscription.
        unsubscribe = subscribeToSessionChanges((session) => {
          if (!active) return;
          const prevSession = prevSessionRef.current;
          prevSessionRef.current = session;
          dispatch({ type: 'resolved', session });

          // Session expired (had a session, now null) — not on an auth page
          if (prevSession && !session) {
            clearPlanLimits(prevSession.user.id);
            // The account is gone: no Local Store of it may paint behind a guest
            // session, and the expiry sends the page to the login form anyway —
            // the last screens it painted go with the pointer (#495).
            clearCachedProfile(prevSession.user.id);
            // The badges are chrome, not rows, but they are the last account's
            // numbers: an expiry is a sign-out the member did not perform, and
            // the login screen behind it must not wear them.
            clearBadgeCounts(prevSession.user.id);
            dispatch({ type: 'profileCleared' });
            if (isBundledRuntime()) {
              const leaving = userIdentity(prevSession.user.id);
              void import('@/frontend/state/cached-read/native-cache')
                .then(({ nativeClearSensitiveIdentity }) => nativeClearSensitiveIdentity(leaving))
                .catch(() => undefined);
              void import('@/frontend/shared/local-store/native-adapter')
                .then(({ clearNativeLocalStoreIdentity }) => clearNativeLocalStoreIdentity(leaving))
                .catch(() => undefined);
            }
            clearPersistedIdentity();
            clearSnapshots();
            publishReadCache({
              type: 'purge',
              identity: userIdentity(prevSession.user.id),
            });
            // An expiry is a sign-out the user did not perform: the cached renders
            // may still belong to the account that just lost its session.
            void purgeServiceWorkerCaches();
            // The presence topics are the tab's, not a screen's (ADR-0171): their
            // grace window is for a route change, so an identity change closes
            // them here rather than leaving a joined channel behind.
            void import('@/frontend/state/chats/presence-channels')
              .then(({ closeAllChatPresence }) => closeAllChatPresence())
              // Best-effort: a chunk that fails to load must not become an
              // unhandled rejection while the tab is already leaving the session.
              .catch(() => undefined);
            if (!AUTH_PATHS.some((p) => pathnameRef.current.startsWith(p))) {
              const currentPath = pathnameRef.current;
              const loginPath =
                currentPath && currentPath !== '/'
                  ? `/auth/login?session_expired=1&redirect=${encodeURIComponent(currentPath)}`
                  : '/auth/login?session_expired=1';
              router.push(loginPath);
            }
            return;
          }

          rememberResolvedIdentity(session?.user ?? null);
        });

        resolve();

        if (bundled) {
          // A launch with no radio restored nothing; the Keystore refresh token
          // is still there, so the first moment the network returns or the app
          // comes back to the foreground retries.
          onOnline = resolve;
          window.addEventListener('online', onOnline);
          onVisible = () => {
            if (document.visibilityState === 'visible') resolve();
          };
          document.addEventListener('visibilitychange', onVisible);
        }
      })
      .catch(() => {
        // A lazy chunk that cannot load is the same answer as a failed check:
        // stop waiting instead of surfacing an unhandled rejection.
        if (active) dispatch({ type: 'loadFailed' });
      });

    return () => {
      active = false;
      unsubscribe?.();
      if (onOnline) window.removeEventListener('online', onOnline);
      if (onVisible) document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router]);

  const signOut = useCallback(async () => {
    const { signOutSession } = (await import('@/frontend/api/auth')) as AuthApi;
    await signOutSession();
    // The sign-out already removed the device copy; the state must not keep
    // painting it in the frame before the page navigates away.
    dispatch({ type: 'profileCleared' });
  }, []);

  // The Admin allowlist never leaves the server; only this boolean crosses to the
  // client. Keyed on the user id so a token refresh doesn't re-probe, and defaulted
  // to `false` so a failure can only hide the entry — never expose it. The same
  // response carries the profile display name, so this costs no extra round-trip.
  const userId = state.session?.user?.id ?? null;

  /**
   * The identity to paint while the session check runs: the account this device
   * last resolved. It names a namespace, not a credential, and the read below
   * still waits for `userId` before it asks the server anything (#2399).
   */
  // The identity to paint while the session check runs: the account this device
  // last resolved. It names a namespace, not a credential, and the read below
  // still waits for `userId` before it asks the server anything (#2399).
  const persistedIdentity = useSyncExternalStore(
    subscribeToPersistedIdentity,
    readPersistedIdentity,
    () => null
  );
  const paintUserId = userId ?? identityUserId(persistedIdentity ?? GUEST_IDENTITY);

  // The device's own copy, read synchronously so the first client frame after a
  // reload already has the profile. Same shape as the homepage strip: the shell
  // is root chrome, so the generic read cache's hook would ride every route.
  const cachedProfileRaw = useSyncExternalStore(
    NO_SUBSCRIBE,
    () => (paintUserId ? readCachedProfileRaw(paintUserId) : null),
    () => null
  );
  const cachedProfile = useMemo(
    () => (paintUserId ? parseCachedProfile(cachedProfileRaw) : null),
    [paintUserId, cachedProfileRaw]
  );

  // What the shell paints: the server's answer once it belongs to this identity,
  // the device's last copy before that. Derived during render so the first
  // client frame of a reopen already carries it — seeding through an effect
  // would paint one empty frame first, which is the flash being fixed. Offline,
  // the cached entry carries every field the account surfaces draw, so the
  // offline screen is the same screen, not a stripped-down one.
  const paintedProfile = useMemo(() => {
    if (paintUserId === null) return null;
    if (state.profileFor === paintUserId) {
      return {
        name: state.profileName,
        avatarUrl: state.profileAvatarUrl,
        bio: state.profileBio,
        email: state.user?.email ?? cachedProfile?.email ?? null,
        username: state.profileUsername,
        gender: state.profileGender,
        dateCalendar: state.dateCalendar,
        isAdmin: state.isAdmin,
      };
    }
    if (!cachedProfile) return null;
    return {
      name: cachedProfile.name,
      avatarUrl: cachedProfile.avatarUrl,
      bio: cachedProfile.bio,
      email: cachedProfile.email,
      username: cachedProfile.username,
      gender: cachedProfile.gender,
      dateCalendar: cachedProfile.dateCalendar,
      isAdmin: cachedProfile.isAdmin,
    };
  }, [paintUserId, state, cachedProfile]);

  useEffect(() => {
    // A resolved nobody is not a sign-out: the seed stays so an unconfirmed
    // account keeps its rows read-only (ADR-0031). Only a real sign-out or the
    // expiry branch clears it.
    if (!userId) return;

    let active = true;

    void import('@/frontend/api/me')
      .then(({ getMe }) =>
        getMe()
          .then((me) => {
            // The device may have signed this account out while the read was in
            // flight; a late answer must not re-create its entry.
            if (!active || readPersistedIdentity() !== userIdentity(userId)) return;
            const previous = parseCachedProfile(readCachedProfileRaw(userId));
            writeCachedProfile(userId, toCachedProfile(me, previous));
            dispatch({ type: 'profileLoaded', userId, profile: me });
          })
          .catch(() => {
            // A failed read keeps the device's copy rather than blanking the
            // card, exactly as the seeded first paint would show it.
          })
      )
      .catch(() => {
        // A chunk that cannot load keeps the device's copy too.
      });

    return () => {
      active = false;
    };
  }, [userId]);

  // One client-side publication point: every display formatter reads this
  // value, so a switch on the account page changes the whole app at once. The
  // cached profile's choice stands in until the server answers, so an offline
  // reopen formats its dates the way the online screen did.
  const paintedDateCalendar =
    state.profileFor === paintUserId
      ? state.dateCalendar
      : (cachedProfile?.dateCalendar ?? state.dateCalendar);
  useEffect(() => {
    setActiveDateCalendar(paintedDateCalendar);
  }, [paintedDateCalendar]);

  // The assistant's name, face and voice are read once for the session, not per
  // surface (ADR-0229): the panel, the chats row, the account door and the
  // memory page all paint the member's own name, and each one asking would be
  // the same no-store read repeated. A signed-out reader gets the default.
  useEffect(() => {
    if (!userId) {
      dispatch({ type: 'assistantCleared' });
      return;
    }

    let active = true;

    void import('@/frontend/api/assistant-identity')
      .then(({ getAssistantIdentity }) =>
        getAssistantIdentity()
          .then((result) => {
            if (!active) return;
            if (result.success && result.identity) {
              dispatch({ type: 'assistantLoaded', identity: result.identity });
            } else {
              dispatch({ type: 'assistantCleared' });
            }
          })
          .catch(() => {
            // Keep the default name rather than turning every label into an error.
            if (active) dispatch({ type: 'assistantCleared' });
          })
      )
      .catch(() => {
        // A chunk that cannot load keeps the default name too.
        if (active) dispatch({ type: 'assistantCleared' });
      });

    return () => {
      active = false;
    };
  }, [userId]);

  // The Realtime socket is the session's, not a screen's (ADR-0169). Opening it
  // as soon as the member is known is what makes the first thread they open
  // join a live socket instead of paying a handshake on a keystroke; a guest
  // opens nothing. Deferred and idempotent — see `warmRealtimeSocket`.
  useEffect(() => {
    if (userId) warmRealtimeSocket();
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    // The bundle's cold-start drain (#2509): a write queued while offline and
    // left over process death replays through the worker's own product
    // registry, with the shell's Bearer token, as soon as the session is known
    // and again when the radio returns.
    const drain = () => {
      void runBundleOutboxDrain();
    };
    drain();
    window.addEventListener('online', drain);
    return () => window.removeEventListener('online', drain);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;

    // The plan caps and allowance, cached for the offline create checks, plus
    // whatever this device counted while it was away. A refresh on `online`
    // keeps them current without a poll.
    const refresh = () => {
      void refreshPlanLimits(userId);
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [userId]);

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    try {
      const { getMe } = await import('@/frontend/api/me');
      const me = await getMe();
      // The next boot paints this answer; a failed write costs one network read.
      const previous = parseCachedProfile(readCachedProfileRaw(userId));
      writeCachedProfile(userId, toCachedProfile(me, previous));
      dispatch({ type: 'profileLoaded', userId, profile: me });
    } catch {
      // Keep the last known values when a refresh fails.
    }
  }, [userId]);

  const chooseDateCalendar = useCallback(
    async (calendar: DateCalendar) => {
      const { setDateCalendar } = await import('@/frontend/api/account-date-calendar');
      const result = await setDateCalendar(calendar);
      if (!result.success || result.dateCalendar !== calendar) {
        throw new Error(result.error ?? 'تعذّر حفظ الإعداد.');
      }
      if (userId) patchCachedProfile(userId, { dateCalendar: calendar });
      dispatch({ type: 'dateCalendarChosen', dateCalendar: calendar });
    },
    [userId]
  );

  const refreshAssistantIdentity = useCallback(async () => {
    if (!userId) return;
    try {
      const { getAssistantIdentity } = await import('@/frontend/api/assistant-identity');
      const result = await getAssistantIdentity();
      if (result.success && result.identity) {
        writeCachedAssistantIdentity(userId, result.identity);
        dispatch({ type: 'assistantLoaded', identity: result.identity });
      }
    } catch {
      // Same rule as the profile: the last known name survives a failed refresh.
    }
  }, [userId]);

  /**
   * A remembered account without a confirmed session is painted as a member so
   * cached rows keep their owner's screen instead of falling back to the guest
   * prompt offline. `hasLiveSession` stays false: no network write may treat
   * this paint namespace as a credential.
   */
  const rememberedUserId = identityUserId(persistedIdentity ?? GUEST_IDENTITY);
  const unconfirmedUserId =
    !state.isLoading && state.user === null && rememberedUserId !== null ? rememberedUserId : null;
  const paintedAssistant = useMemo(() => {
    if (state.assistantName !== null || !cachedProfile) {
      return {
        name: state.assistantName,
        voice: state.assistantVoice,
        avatarUrl: state.assistantAvatarUrl,
      };
    }
    return {
      name: cachedProfile.assistantName,
      voice: cachedProfile.assistantVoice,
      avatarUrl: cachedProfile.assistantAvatarUrl,
    };
  }, [state.assistantName, state.assistantVoice, state.assistantAvatarUrl, cachedProfile]);
  const value = useMemo(() => {
    const user = state.user ?? (unconfirmedUserId ? ({ id: unconfirmedUserId } as User) : null);
    return {
      user,
      session: state.session,
      isLoading: state.isLoading,
      isAdmin: paintedProfile?.isAdmin ?? false,
      hasLiveSession: state.user !== null,
      isUnconfirmed: unconfirmedUserId !== null,
      // The profile group belongs to the identity being painted: a late answer
      // for the account that just left is held in state but never rendered.
      profileName: paintedProfile?.name ?? null,
      profileEmail: paintedProfile?.email ?? null,
      profileAvatarUrl: paintedProfile?.avatarUrl ?? null,
      profileUsername: paintedProfile?.username ?? null,
      profileBio: paintedProfile?.bio ?? null,
      profileGender: paintedProfile?.gender ?? null,
      dateCalendar: paintedDateCalendar,
      chatUnread: state.chatUnread,
      chatUnreadFor: state.chatUnreadFor,
      notificationsUnread: state.notificationsUnread,
      notificationsUnreadFor: state.notificationsUnreadFor,
      chooseDateCalendar,
      assistantName: paintedAssistant.name ?? ASSISTANT_DEFAULT_NAME,
      assistantVoice: paintedAssistant.voice,
      assistantAvatarUrl: paintedAssistant.avatarUrl,
      signOut,
      refreshProfile,
      refreshAssistantIdentity,
    };
  }, [
    state,
    unconfirmedUserId,
    paintedProfile,
    paintedDateCalendar,
    paintedAssistant,
    signOut,
    refreshProfile,
    chooseDateCalendar,
    refreshAssistantIdentity,
  ]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
