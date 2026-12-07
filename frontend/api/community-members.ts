import { request } from '@/frontend/transport/http';
import type { MemberFollowStatesRequest } from '@/shared/contracts/community';
import type { FollowState } from '@/shared/contracts/follows';

/**
 * The cached hub's per-viewer states, as one batched read.
 *
 * The public document is the same for everyone, so its roster arrives without
 * states. A signed-in visitor asks for the visible page's states once the session
 * settles; a guest never calls this and keeps the sign-in prompt on every row.
 */
export async function fetchMemberFollowStates(
  memberIds: string[]
): Promise<Record<string, FollowState>> {
  const body: MemberFollowStatesRequest = { memberIds };
  const { states } = await request<{ states: Record<string, FollowState> }>(
    '/api/community/members/states',
    { method: 'POST', body: JSON.stringify(body) }
  );
  return states;
}
