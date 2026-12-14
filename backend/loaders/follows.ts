import 'server-only';

import { createFollowsService } from '@/backend/config/follows';
import { identity } from '@/backend/config/identity';
import { createPublicUsersRepositoryServer } from '@/backend/config/users';
import type { FollowListPage } from '@/shared/contracts/follows';

export interface OwnFollowList {
  /** False when the request has no session; the page sends them to sign in. */
  signedIn: boolean;
  /** The caller's own handle, so the route can refuse someone else's list. */
  username: string | null;
  page: FollowListPage | null;
}

export interface OwnFollowListPage {
  /** The caller's own handle. */
  username: string;
  page: FollowListPage;
}

/**
 * The caller's own list, for a member id already resolved.
 *
 * Split from {@link loadOwnFollowList} so the API can answer the identity its
 * descriptor already authenticated (a session cookie today, a Bearer token from
 * the bundled app in phase 7) instead of resolving the session a second time.
 */
export async function listOwnFollows(
  memberId: string,
  kind: 'followers' | 'following',
  page: number
): Promise<OwnFollowListPage | null> {
  const [viewer, list] = await Promise.all([
    createPublicUsersRepositoryServer().getById(memberId),
    createFollowsService().list(memberId, memberId, kind, page),
  ]);
  if (!viewer) return null;
  return { username: viewer.username, page: list };
}

/**
 * The caller's own follower or following list.
 *
 * Never cached and never keyed by a handle: the list is private, so the only
 * identity it is read for is the request's own. The page compares the returned
 * handle with the one in the URL and answers not-found for anyone else's - which
 * is why no `?handle=` parameter exists to be tampered with.
 *
 * The counts a profile draws are not here on purpose: the profile page reads
 * them with the viewer's standing in one call
 * (`createFollowsService().viewerState`), so a profile render never depends on
 * this loader.
 */
export async function loadOwnFollowList(
  kind: 'followers' | 'following',
  page: number
): Promise<OwnFollowList> {
  const { user } = await identity.resolveSession();
  if (!user) return { signedIn: false, username: null, page: null };

  const list = await listOwnFollows(user.id, kind, page);
  if (!list) return { signedIn: false, username: null, page: null };

  return { signedIn: true, username: list.username, page: list.page };
}
