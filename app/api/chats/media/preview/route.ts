import { NextResponse } from 'next/server';

import { getChatMediaPreview } from '@/backend/controllers/chat';
import { parsePdfRotation } from '@/backend/services/chat/pdf-preview';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { defineStreamRoute } from '@/backend/transport/route';

/**
 * One page of a generated PDF as a PNG, for the same viewer fallback.
 *
 * `storagePath` is pinned to `conversationId` by the service, exactly like the
 * text and signed-URL routes; the browser never sends a vendor URL.
 */
export const GET = defineStreamRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const conversationId = request.nextUrl.searchParams.get('conversationId') ?? '';
      const storagePath = request.nextUrl.searchParams.get('path') ?? '';
      const mimeType = request.nextUrl.searchParams.get('mimeType') ?? '';
      const rawPage = request.nextUrl.searchParams.get('page') ?? '1';
      const rotation = parsePdfRotation(request.nextUrl.searchParams.get('rotation'));

      if (!conversationId || !storagePath || !mimeType) {
        return NextResponse.json(
          { success: false, error: 'الملف غير موجود' },
          { status: 400, headers: NO_STORE }
        );
      }
      if (!/^[0-9]{1,3}$/.test(rawPage) || Number(rawPage) < 1 || rotation === null) {
        return NextResponse.json(
          { success: false, error: 'رقم الصفحة غير صالح' },
          { status: 400, headers: NO_STORE }
        );
      }

      return getChatMediaPreview(
        identity,
        conversationId,
        storagePath,
        mimeType,
        Number(rawPage),
        rotation
      );
    },
  }
);
