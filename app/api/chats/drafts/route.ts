import { NextRequest } from 'next/server';

import { deleteChatDraft, getChatDraft, saveChatDraft } from '@/backend/controllers/chat-drafts';
import { toNextResponse } from '@/backend/transport/http-result';

/** One composer's unsent words, shared by the member's devices. */
export async function GET(req: NextRequest) {
  return toNextResponse(await getChatDraft(req.nextUrl.searchParams.get('scope')));
}

export async function PUT(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return toNextResponse(await saveChatDraft(body, req.headers));
}

export async function DELETE(req: NextRequest) {
  return toNextResponse(await deleteChatDraft(req.nextUrl.searchParams.get('scope'), req.headers));
}
