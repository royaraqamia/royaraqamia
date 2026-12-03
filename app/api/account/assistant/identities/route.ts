import { NextRequest } from 'next/server';

import { listAssistantIdentities } from '@/backend/controllers/assistant-identity';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * `/api/account/assistant/identities`: every name and face this member chose,
 * keyed by assistant key. One read serves the hub, the Chats list and the thread
 * headers; the single-key route below it owns the writes. Never cached.
 */
export async function GET(_req: NextRequest) {
  return toNextResponse(await listAssistantIdentities());
}
