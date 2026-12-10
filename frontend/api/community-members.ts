import { request } from '@/frontend/transport/http';
import type {
  MemberFollowStatesRequest,
  MemberPresence,
  MemberPresenceRequest,
} from '@/shared/contracts/community';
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

/** One request carries at most the roster page the hub draws. */
const MEMBER_PRESENCE_BATCH = 50;

/**
 * The visible roster's online members, in pages of the contract's own cap.
 *
 * It answers only members inside the shared online window, each with the stamp
 * that lit its dot, so `PresenceAvatar` can age the dot out locally instead of
 * the list polling (ADR 0218, ADR 0262). Not cached and session-gated: a guest
 * never reaches here, because the roster does not ask on their behalf.
 */
export async function fetchMemberPresence(memberIds: string[]): Promise<MemberPresence> {
  const unique = [...new Set(memberIds)];
  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += MEMBER_PRESENCE_BATCH) {
    batches.push(unique.slice(index, index + MEMBER_PRESENCE_BATCH));
  }

  const online: MemberPresence = {};
  for (const batch of batches) {
    const body: MemberPresenceRequest = { memberIds: batch };
    const { online: answered } = await request<{ online: MemberPresence }>(
      '/api/community/presence',
      { method: 'POST', body: JSON.stringify(body) }
    );
    Object.assign(online, answered);
  }
  return online;
}
