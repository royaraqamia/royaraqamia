import { NextRequest } from 'next/server';

import {
  readAssistantIdentity,
  resetAssistantIdentity,
  saveAssistantIdentity,
} from '@/backend/controllers/assistant-identity';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * `GET /api/account/assistant/identity`: the general assistant's identity — the
 * `default` alias of `/api/account/assistant/identities/[key]` (ADR-0234). Old
 * clients keep working; specialists use the keyed route.
 *
 * `PUT` replaces it with the fields the page holds; `DELETE` deletes that row
 * and answers the deployment's default. All three answer `no-store`: a name
 * belongs to one member.
 */
export async function GET() {
  return toNextResponse(await readAssistantIdentity());
}

export async function PUT(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return toNextResponse(await saveAssistantIdentity(body, req.headers));
}

export async function DELETE(req: NextRequest) {
  return toNextResponse(await resetAssistantIdentity(req.headers));
}
