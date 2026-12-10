import { NextRequest } from 'next/server';

import { listChatMessages, sendChatMessage } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // `before` steps back through the thread; `after` asks only for the lines
  // newer than the newest one the member holds (#2262), which is what a live
  // insert costs instead of the whole page.
  return toNextResponse(
    await listChatMessages(
      id,
      req.nextUrl.searchParams.get('before'),
      req.nextUrl.searchParams.get('after'),
      // `with=thread` rides the header on the page (#2264), so a cold open is
      // one request instead of two. Every other caller leaves it out.
      req.nextUrl.searchParams.get('with') === 'thread',
      // The site asks for that header without the composer's meters (#2325);
      // the quota route answers them on the screen that stages a file.
      req.nextUrl.searchParams.get('quota') !== '0'
    )
  );
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return toNextResponse(await sendChatMessage(id, body, req.headers));
}
