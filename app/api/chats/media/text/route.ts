import { NextResponse } from 'next/server';

import { getChatMediaText } from '@/backend/controllers/chat';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { toNextResponse } from '@/backend/transport/http-result';
import { defineStreamRoute } from '@/backend/transport/route';

/** The words inside a generated document, bounded and read as the member. */
export const GET = defineStreamRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const conversationId = request.nextUrl.searchParams.get('conversationId') ?? '';
      const storagePath = request.nextUrl.searchParams.get('path') ?? '';
      const mimeType = request.nextUrl.searchParams.get('mimeType') ?? '';
      if (!conversationId || !storagePath || !mimeType) {
        return NextResponse.json({ success: false, error: 'الملف غير موجود' }, { status: 400 });
      }

      const response = toNextResponse(
        await getChatMediaText(identity, conversationId, storagePath, mimeType)
      );
      response.headers.set('Cache-Control', NO_STORE['Cache-Control']);
      return response;
    },
  }
);
