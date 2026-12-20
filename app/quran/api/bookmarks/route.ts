import { saveQuranBookmark } from '@/backend/controllers/quran';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { QuranBookmarkWriteSchema } from '@/shared/contracts/quran';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(QuranBookmarkWriteSchema, body);
      if (!parsed.ok) return parsed.result;
      return saveQuranBookmark(parsed.data);
    },
  }
);
