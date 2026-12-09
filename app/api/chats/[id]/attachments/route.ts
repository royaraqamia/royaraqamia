import { NextRequest } from 'next/server';

import { getChatAttachments } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * A page's attachments, signed in one answer (#2302).
 *
 * The thread's pictures were signed one per mount, so a page with ten of them
 * opened ten requests before the first could paint. `ids` names the attachments
 * the page holds; the controller bounds how many, and the thread they belong to
 * is the route's own, so a batch cannot reach across conversations.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ids = (req.nextUrl.searchParams.get('ids') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  return toNextResponse(await getChatAttachments(id, ids));
}
