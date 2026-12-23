import {
  authenticatePdfPreviewBackfill,
  backfillPdfPreviews,
} from '@/backend/controllers/chat-attachments';
import { defineRoute } from '@/backend/transport/route';

/** Daily bounded backfill of PDF page pictures for existing chat attachments. */
export const GET = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticatePdfPreviewBackfill(request.headers),
    handler: async () => backfillPdfPreviews(),
  }
);
