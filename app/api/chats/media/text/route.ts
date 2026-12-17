import { NextRequest, NextResponse } from 'next/server';

import { getChatMediaText } from '@/backend/controllers/chat';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { toNextResponse } from '@/backend/transport/http-result';

/** The words inside a generated document, bounded and read as the member. */
export async function GET(req: NextRequest) {
  const conversationId = req.nextUrl.searchParams.get('conversationId') ?? '';
  const storagePath = req.nextUrl.searchParams.get('path') ?? '';
  const mimeType = req.nextUrl.searchParams.get('mimeType') ?? '';
  if (!conversationId || !storagePath || !mimeType) {
    return NextResponse.json({ success: false, error: 'الملف غير موجود' }, { status: 400 });
  }

  const response = toNextResponse(await getChatMediaText(conversationId, storagePath, mimeType));
  response.headers.set('Cache-Control', NO_STORE['Cache-Control']);
  return response;
}
