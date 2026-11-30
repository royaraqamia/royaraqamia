import { NextRequest } from 'next/server';

import { startSpecialistChat } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * One thread under a catalogue key (#2012). The general assistant keeps
 * `POST /api/chats/assistant`; this route starts a hired specialist and answers
 * the id the hub navigates to.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return toNextResponse(await startSpecialistChat(body, req.headers));
}
