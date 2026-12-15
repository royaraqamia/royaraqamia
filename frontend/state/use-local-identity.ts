'use client';

import { useSyncExternalStore, useEffect, useRef } from 'react';
import { useSession } from '@/frontend/state/session-provider';
import { closeIdentityStores } from '@/frontend/shared/local-store/connection';
import {
  GUEST_IDENTITY,
  readPersistedIdentity,
  subscribeToPersistedIdentity,
  userIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';

/**
 * Which identity's Local Store a surface paints with (#493).
 *
 * The bug this closes is a serial chain: HTML → hydrate → dynamic auth import →
 * cookie check → `getSession()` → _then_ mount the shell → _then_ open IndexedDB
 * → paint. The rows are on disk the whole time; only the answer to "whose rows"
 * was missing, and it is now persisted (`frontend/shared/local-store/identity`).
 *
 * So the order is inverted: {@link LocalIdentityState.identity} is available on
 * the first client render, and the session check runs in parallel and
 * reconciles. Two properties matter and both are why this is a hook rather than
 * a `localStorage.getItem` at each call site:
 *
 *   * **The identity does not flap.** It is `user:<id>` from the persisted value
 *     *and* from the session once that lands, so the store opens once. A store
 *     effect keyed on `[identity]` therefore never reopens mid-read — which is
 *     the Quran reader's guest-flash and position reset.
 *   * **A failed check is not a sign-out.** A session that resolves to "nobody"
 *     while an account was remembered leaves the last-known rows on screen
 *     (`isUnconfirmed`) instead of silently swapping the guest namespace in
 *     (ADR-0031's needs-connection). Only `clearPersistedIdentity` — which both
 *     sign-out paths call — moves a device back to guest.
 *
 * `isLoading` stays available for account-only affordances (the admin entry, the
 * profile menu, a write that needs a credential). It must never gate the list.
 * Network work reads `hasSession`: `identity` is a paint namespace and may be an
 * unconfirmed account, which keeps its rows on screen but earns no requests.
 */
export interface LocalIdentityState {
  /** The partition to open. Never null: a first visit is a guest visit. */
  identity: LocalIdentity;
  /**
   * The **session's** account id, or null while it is unresolved or absent.
   * Deliberately not the identity's id: a remembered-but-unconfirmed identity
   * names a namespace, it does not prove a credential. Callers that need the
   * namespace's id use `identityUserId(identity)`.
   */
  sessionUserId: string | null;
  /**
   * A live session exists. This — never {@link identity} — gates network work:
   * the identity can name a remembered account whose session expired, and rows
   * stay visible in that namespace while no request may carry its credential.
   */
  hasSession: boolean;
  /** The session check has not answered yet. Gates credentials, never rows. */
  isLoading: boolean;
  /**
   * The session answered "nobody", but this device remembers an account — an
   * expired session, or a check that could not reach the network. The rows stay
   * visible and should be presented as read-only until the session returns.
   */
  isUnconfirmed: boolean;
}

/** There is no `localStorage` during the server render, so nothing is remembered. */
function serverIdentity(): LocalIdentity | null {
  return null;
}

export function useLocalIdentity(): LocalIdentityState {
  const session = useSession();
  const { user, isLoading } = session;
  // SessionProvider may expose a remembered paint user while the network cannot
  // confirm the session. Only a live session is a credential; tests that mock
  // `useSession` without the flag keep the old `user !== null` reading.
  const hasLiveSession =
    typeof (session as { hasLiveSession?: unknown }).hasLiveSession === 'boolean'
      ? (session as { hasLiveSession: boolean }).hasLiveSession
      : user !== null;

  // `useSyncExternalStore` rather than `useState(initializer)`: the server
  // render has no storage, so an initializer would answer `null` on the
  // hydrating render and only correct itself in an effect — one frame of guest
  // store, which is the flash this closes. With a server snapshot of `null`,
  // React uses it for hydration and re-reads the real value before the effects
  // that open a store.
  const persisted = useSyncExternalStore(
    subscribeToPersistedIdentity,
    readPersistedIdentity,
    serverIdentity
  );

  const sessionIdentity = hasLiveSession && user ? userIdentity(user.id) : null;
  const identity = sessionIdentity ?? persisted ?? GUEST_IDENTITY;

  // An identity change is the one thing that closes a store (#494): the
  // previous partition's connection is not left open for the rest of the
  // document, and the next surface opens the new one. A route change within the
  // same identity closes nothing, which is the point of the registry.
  const previousIdentity = useRef(identity);
  useEffect(() => {
    const previous = previousIdentity.current;
    if (previous === identity) return;
    previousIdentity.current = identity;
    void closeIdentityStores(previous);
  }, [identity]);

  return {
    identity,
    sessionUserId: hasLiveSession ? (user?.id ?? null) : null,
    hasSession: hasLiveSession,
    isLoading,
    isUnconfirmed:
      !isLoading && !hasLiveSession && persisted !== null && persisted !== GUEST_IDENTITY,
  };
}
