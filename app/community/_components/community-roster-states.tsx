'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { fetchMemberFollowStates } from '@/frontend/api/community-members';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import type { PublicUser } from '@/shared/contracts/users';
import type { FollowState } from '@/shared/contracts/follows';

export interface RosterViewerStates {
  states: Record<string, FollowState> | null;
  pending: boolean;
}

const RosterStatesContext = createContext<RosterViewerStates | null>(null);

const EMPTY_STATES: Record<string, FollowState> = {};

/**
 * The cached hub's missing half: the viewer's states for the visible roster.
 *
 * The page cannot attach them without making its public document per-viewer, so
 * the roster asks once after the session settles. `pending` keeps each button's
 * slot warm while that read is in flight; a failure leaves the rows undrawn
 * rather than guessing a control from a state that was never read. The following
 * page passes `states` already, so it never makes this request.
 *
 * The answer is a member read, so it goes through `useCachedRead` (ADR-0268)
 * and the key names the visible roster: returning to the same hub paints the
 * states the device already has instead of leaving every button pending. It is
 * not persisted to IndexedDB — a roster is a function of who is on screen, and
 * every permutation of ids would be its own entry — but the synchronous
 * snapshot is exactly one frame of what the member last saw, which is the paint
 * this removes.
 */
function useFetchedStates(
  members: PublicUser[],
  states: Record<string, FollowState> | undefined,
  skip: boolean
): RosterViewerStates {
  const { identity, hasSession, isUnconfirmed } = useLocalIdentity();
  const ids = members.map((member) => member.id).join(',');

  const roster = useCachedRead<Record<string, FollowState>>({
    identity,
    key: `community:roster-states:${ids}`,
    read: () => fetchMemberFollowStates(ids.split(',')),
    enabled: !skip && !states && (hasSession || isUnconfirmed) && ids !== '',
    persist: false,
  });
  const fetched = roster.data ?? (roster.failed ? EMPTY_STATES : null);

  return { states: states ?? fetched, pending: !states && fetched === null };
}

/**
 * One read for the roster, above the responsive split: the mobile strip and the
 * desktop panel hand over on the first media-query effect, and a fetch owned by
 * either copy would run twice on a wide screen. The provider owns it once; a
 * list drawn on its own (in a test, or outside the hub) falls back to its own.
 */
export function CommunityRosterStatesProvider({
  members,
  states,
  children,
}: {
  members: PublicUser[];
  states?: Record<string, FollowState>;
  children: ReactNode;
}) {
  const value = useFetchedStates(members, states, false);
  return <RosterStatesContext.Provider value={value}>{children}</RosterStatesContext.Provider>;
}

export function useRosterViewerStates(
  members: PublicUser[],
  states: Record<string, FollowState> | undefined
): RosterViewerStates {
  const provided = useContext(RosterStatesContext);
  // Called unconditionally: the provider's copy still renders here, it just
  // does no I/O because the provider answered for both responsive copies.
  const own = useFetchedStates(members, states, provided !== null);
  return provided ?? own;
}
