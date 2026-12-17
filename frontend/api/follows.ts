import type { FollowToggleResponse } from '@/shared/contracts/follows';
import { ApiError, NETWORK_ERROR_MESSAGE, fetchAuthorized } from '@/frontend/transport/http';

/**
 * The follow routes, as the profile draws them.
 *
 * One handle in the path, one decoded body out: both clients read the same
 * `FollowToggleResponse`, so the button and the numbers above it come from the
 * server's answer rather than from what the click assumed.
 *
 * The read is the app's half of the contract, and the site reads it too now
 * that a profile's document is public (ADR-0255's 2026-12-13 amendment): the
 * standing it answers is the one part of the header the cached document cannot
 * carry, so the control asks for it on mount and stands pending until it lands.
 */

async function authorized(input: string, options: RequestInit = {}): Promise<Response> {
  try {
    return await fetchAuthorized(input, options);
  } catch (error) {
    throw new ApiError(NETWORK_ERROR_MESSAGE, undefined, { cause: error });
  }
}

async function readBody(response: Response): Promise<FollowToggleResponse> {
  const body = (await response.json().catch(() => null)) as FollowToggleResponse | null;
  if (!body) {
    return { success: false, state: 'not_following', error: 'تعذَّر تحديث المتابعة.' };
  }
  return body;
}

function handlePath(username: string): string {
  return `/api/users/${encodeURIComponent(username)}/follow`;
}

export async function followMember(username: string): Promise<FollowToggleResponse> {
  const response = await authorized(handlePath(username), { method: 'POST' });
  return readBody(response);
}

/**
 * The viewer's standing with one member, and the member's numbers.
 *
 * The app has drawn its own header from this read since it had no server
 * render. The site reads it when the header is no longer rendered for one
 * viewer: the public half paints from the document, and this answers the half
 * that is about the person looking at it.
 */
export async function getFollowState(username: string): Promise<FollowToggleResponse> {
  const response = await authorized(handlePath(username), { cache: 'no-store' });
  return readBody(response);
}

export async function unfollowMember(username: string): Promise<FollowToggleResponse> {
  const response = await authorized(handlePath(username), { method: 'DELETE' });
  return readBody(response);
}

/**
 * Lift a block, so a blocked profile can offer the only action it has.
 *
 * The write belongs to the chat routes (`DELETE /api/chats/blocks/[userId]`),
 * because blocking is the chat's own table and this change only renamed it. It
 * is written here rather than imported from `frontend/api/chats` so the
 * community route does not pull the whole chat client into its bundle for one
 * fetch.
 */
export async function unblockMember(userId: string): Promise<void> {
  await authorized(`/api/chats/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}
