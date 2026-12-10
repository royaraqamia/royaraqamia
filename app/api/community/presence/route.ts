import { NextRequest } from 'next/server';
import { listMemberPresence } from '@/backend/controllers/community';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * The visible roster's online members, read when the list opens (ADR 0262).
 * A POST because the ids are a set, and `no-store` in the controller because
 * presence belongs to one visitor and must never enter the public cache.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { memberIds?: unknown } | null;
  return toNextResponse(await listMemberPresence(body?.memberIds));
}
