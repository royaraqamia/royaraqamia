import { NextResponse } from 'next/server';

import { getChatMedia, getChatMediaDownload } from '@/backend/controllers/chat';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { toNextResponse } from '@/backend/transport/http-result';
import { defineStreamRoute } from '@/backend/transport/route';

/**
 * One member-paid picture or clip (ADR-0216). The descriptor in the chat message
 * names this route with a conversation id and a storage object inside it; the
 * service checks that the member is in that conversation and answers a fresh
 * short-lived URL. A browser never sees a vendor token or a vendor link.
 */
export const GET = defineStreamRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const conversationId = request.nextUrl.searchParams.get('conversationId') ?? '';
      const storagePath = request.nextUrl.searchParams.get('path') ?? '';
      if (!conversationId || !storagePath) {
        return NextResponse.json({ success: false, error: 'الملف غير موجود' }, { status: 400 });
      }

      const download = request.nextUrl.searchParams.get('download') === '1';
      const response = toNextResponse(
        download
          ? await getChatMediaDownload(
              identity,
              conversationId,
              storagePath,
              request.nextUrl.searchParams.get('name')
            )
          : await getChatMedia(identity, conversationId, storagePath)
      );
      response.headers.set('Cache-Control', NO_STORE['Cache-Control']);
      return response;
    },
  }
);
