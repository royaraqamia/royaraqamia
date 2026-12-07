'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { fetchMemberFollowStates } from '@/frontend/api/community-members';
import { useSession } from '@/frontend/state/session-provider';
import type { PublicUser } from '@/shared/contracts/users';
import type { FollowState } from '@/shared/contracts/follows';

export interface RosterViewerStates {
  states: Record<string, FollowState> | null;
  pending: boolean;
}

const RosterStatesContext = createContext<RosterViewerStates | null>(null);

/**
 * The cached hub's missing half: the viewer's states for the visible roster.
 *
 * The page cannot attach them without making its public document per-viewer, so
 * the roster asks once after the session settles. `pending` keeps each button's
 * slot warm while that read is in flight; a failure leaves the rows undrawn
 * rather than guessing a control from a state that was never read. The following
 * page passes `states` already, so it never makes this request.
 */
function useFetchedStates(
  members: PublicUser[],
  states: Record<string, FollowState> | undefined,
  skip: boolean
): RosterViewerStates {
  const { user, isLoading } = useSession();
  const [fetched, setFetched] = useState<Record<string, FollowState> | null>(null);
  const ids = members.map((member) => member.id).join(',');
  const viewer = user?.id ?? null;

  useEffect(() => {
    setFetched(null);
    if (skip || states || isLoading || !viewer || ids === '') return;

    let cancelled = false;
    fetchMemberFollowStates(ids.split(','))
      .then((next) => {
        if (!cancelled) setFetched(next);
      })
      .catch(() => {
        if (!cancelled) setFetched({});
      });
    return () => {
      cancelled = true;
    };
  }, [skip, states, isLoading, viewer, ids]);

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
