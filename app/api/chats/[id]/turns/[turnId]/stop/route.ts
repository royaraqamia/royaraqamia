import { NextRequest } from 'next/server';

import { stopChatAgentTurn } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/** The member's only cancellation: closing a tab or the app is not a stop. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; turnId: string }> }
) {
  const { id, turnId } = await params;
  return toNextResponse(await stopChatAgentTurn(id, turnId, req.headers));
}
