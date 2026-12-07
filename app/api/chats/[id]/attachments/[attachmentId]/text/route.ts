import { NextRequest } from 'next/server';

import { getChatAttachmentText } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * The viewer's text for one document. Same two ids as the signed-URL route,
 * same membership check, and no bytes leave the server: only the extractor's
 * bounded words. A file that is not a document is refused before its object is
 * downloaded.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; attachmentId: string }> }
) {
  const { id, attachmentId } = await params;
  return toNextResponse(await getChatAttachmentText(id, attachmentId));
}
