'use client';

import { getFollowState } from '@/frontend/api/follows';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { identityUserId } from '@/frontend/shared/local-store/identity';
import { FollowBadge } from './follow-badge';
import { FollowButton } from './follow-button';
import type { FollowToggleResponse } from '@/shared/contracts/follows';

interface ProfileStandingProps {
  username: string;
  /** The member's id, so the header knows whose page this is without the server. */
  memberId: string;
}

/**
 * The viewer's half of a public profile header.
 *
 * The profile stopped rendering for one viewer (ADR-0255's 2026-12-13
 * amendment): its document is the same bytes for everyone, so the header can be
 * painted from the client router cache and the server render is reserved for a
 * cold visit. What that document can no longer carry is the pair of facts about
 * the person reading it - whether they follow this member, and whether the
 * member follows them back - so those are read here, and the control stands
 * pending until the server answers.
 *
 * The read is the same `GET /api/users/[username]/follow` the app draws its own
 * header from, through the one member-read hook (`useCachedRead`,
 * ADR-0268). It is the hook's one opt-out: `revalidateBeforePaint` keeps the
 * standing out of the painted copy, because a fifty-fifty guess drawn as a
 * button is the pre-write header ADR-0255 exists to prevent. Nothing is
 * persisted either: a control's state is per viewer and per mount, and the
 * device has no use for it once the screen is gone.
 *
 * `focus` is the second revalidation. A follow written in another tab cannot
 * reach this tab's router cache, and coming back to the tab is the moment the
 * header has to be true again.
 */
function useProfileStanding({ username, memberId }: ProfileStandingProps) {
  const { identity, sessionUserId, hasSession, isUnconfirmed, isLoading } = useLocalIdentity();
  const viewerId = sessionUserId ?? (isUnconfirmed ? identityUserId(identity) : null);
  const isSelf = viewerId !== null && viewerId === memberId;

  const standing = useCachedRead<FollowToggleResponse>({
    identity,
    // The handle names the read, never the viewer: the same profile warms one
    // copy for the account this device is signed in as, and the identity
    // partitions the tiers.
    key: `follow-standing:${username}`,
    read: () => getFollowState(username),
    enabled: hasSession && !isSelf,
    revalidateBeforePaint: true,
    sensitive: true,
    persist: false,
    revalidateOn: ['focus'],
  });

  // The read also answers the member's numbers, and they are deliberately not
  // published: the document's copy may be a page-cache window old, but a read
  // that started before a write can resolve after it and paint the pre-write
  // figure over the write's own answer. The counts line listens to writes
  // (`follow-live.ts`); the public half stays the public half.
  return { ...standing, hasSession, isUnconfirmed, isLoading, isSelf };
}

/** The pending control: the button's own footprint, with no claim on its state. */
function PendingControl() {
  return (
    <span
      aria-hidden="true"
      data-visual="profile-follow-pending"
      className="inline-block h-11 w-28 animate-pulse rounded-full bg-muted"
    />
  );
}

/**
 * The follow control at the header's door row.
 *
 * Four answers, in the order they can be known: the session is still resolving
 * (pending), this is the member themselves («أنت»), the visitor is a guest (the
 * same button, opening the sign-in prompt), and a member's standing (the server
 * answered, or the button would be a guess). A failed read stays pending: it
 * retries on focus, and an outage is not a state to draw.
 *
 * Pending is also the shape of a revalidation. The focus read answers later, and
 * while it is in flight the previous answer is exactly the pre-write standing
 * ADR-0255 exists to keep off the screen - another tab's unfollow has happened
 * and this button still says «إلغاء المتابعة». So the control returns to its
 * pending frame for that window rather than keep its last answer: the same
 * reason it stands pending on the first frame, applied to every revalidated one.
 */
export function ProfileFollowButton({
  username,
  name,
  memberId,
}: ProfileStandingProps & { name?: string | null }) {
  const { data, isLoading, isRefreshing, isSelf, hasSession, isUnconfirmed } = useProfileStanding({
    username,
    memberId,
  });

  if (isLoading) return <PendingControl />;

  if (isSelf) {
    return (
      <FollowButton
        username={username}
        name={name}
        memberId={memberId}
        initialState="self"
        signedIn
        size="md"
      />
    );
  }

  if (!hasSession) {
    // A remembered but unconfirmed account keeps its own profile without a
    // sign-in prompt; another member's control needs the server, so it is
    // omitted offline rather than guessed.
    if (isUnconfirmed) return null;
    return (
      <FollowButton
        username={username}
        name={name}
        memberId={memberId}
        initialState="not_following"
        signedIn={false}
        size="md"
      />
    );
  }

  if (!data?.success || isRefreshing) return <PendingControl />;

  return (
    <FollowButton
      username={username}
      name={name}
      memberId={memberId}
      initialState={data.state}
      signedIn
      size="md"
    />
  );
}

/**
 * «يتابعك», drawn only once the server answered it.
 *
 * The badge is silence when the pair has nothing to report - the owner's own
 * profile, a blocked pair, or a member who does not follow back - so there is
 * no placeholder to reserve for it.
 *
 * It is silent for the same window the button is pending, even when it has a
 * previous answer: «يتابعك» drawn from a standing the focus read is replacing
 * would contradict the pending control beside it, and the pair has to agree.
 */
export function ProfileFollowBadge({ username, memberId }: ProfileStandingProps) {
  const { data, isRefreshing, isSelf, hasSession } = useProfileStanding({ username, memberId });

  if (!hasSession || isSelf || isRefreshing || !data?.success) return null;

  return <FollowBadge state={data.state} followsYou={Boolean(data.followsYou)} />;
}
