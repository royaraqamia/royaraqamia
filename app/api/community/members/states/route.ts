import { NextRequest } from 'next/server';
import { listMemberFollowStates } from '@/backend/controllers/community';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * The cached hub's per-viewer follow states, read at paint time. It is a POST
 * because the ids are a set, and `no-store` in the controller because the answer
 * belongs to one visitor and must not enter the public document's cache.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { memberIds?: unknown } | null;
  return toNextResponse(await listMemberFollowStates(body?.memberIds));
}
