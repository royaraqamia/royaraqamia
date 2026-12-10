import { NextRequest } from 'next/server';

import { getChatMessageVisual } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * One message's stored drawing (#2324). A page read ships the marker, not the
 * SVG; the row asks here when it is about to be drawn, and the RLS policy on
 * `chat_messages` decides whether the caller may see the thread it belongs to.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ messageId: string }> }
) {
  const { messageId } = await params;
  return toNextResponse(await getChatMessageVisual(messageId));
}
