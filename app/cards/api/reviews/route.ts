import { recordFlashcardReview } from '@/backend/controllers/flashcards';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { FlashcardReviewInputSchema } from '@/shared/contracts/flashcards';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(FlashcardReviewInputSchema, body);
      if (!parsed.ok) return parsed.result;
      return recordFlashcardReview(parsed.data);
    },
  }
);
