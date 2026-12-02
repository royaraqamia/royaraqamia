import { NextRequest } from 'next/server';

import { startAssistantDraft } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * `POST /api/chats/assistant/draft`: a conversation's first message.
 *
 * The thread is created only after every refusal has been checked, in the same
 * request as the question and its turn. A draft that is never sent writes no
 * row, and a failed send leaves no empty chat behind (ADR-0113's amendment).
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return toNextResponse(await startAssistantDraft(body, req.headers));
}
