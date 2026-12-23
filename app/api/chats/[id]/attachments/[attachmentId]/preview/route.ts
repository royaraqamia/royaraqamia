import { NextResponse } from 'next/server';

import { getChatAttachmentPreview } from '@/backend/controllers/chat';
import { parsePdfRotation } from '@/backend/services/chat/pdf-preview';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { defineStreamRoute } from '@/backend/transport/route';

/**
 * One page of a chat PDF as a PNG, for the viewer's raster fallback.
 *
 * The response is still the member's own: the same two ids as the signed-URL
 * route go through the same membership check, the slot and the byte ceilings
 * the assistant's document read uses, and no object path or URL leaves it.
 */
export const GET = defineStreamRoute<
  { who: 'member'; limiter: 'none'; body: 'none'; telemetry: 'none' },
  { id: string; attachmentId: string }
>(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) => {
      const raw = request.nextUrl.searchParams.get('page') ?? '1';
      const rotation = parsePdfRotation(request.nextUrl.searchParams.get('rotation'));
      if (!/^[0-9]{1,3}$/.test(raw) || Number(raw) < 1 || rotation === null) {
        return NextResponse.json(
          { success: false, error: 'رقم الصفحة غير صالح' },
          { status: 400, headers: NO_STORE }
        );
      }

      return getChatAttachmentPreview(
        identity,
        params.id,
        params.attachmentId,
        Number(raw),
        rotation
      );
    },
  }
);
