import { createCard } from '@/backend/controllers/flashcards';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { FlashcardWriteSchema } from '@/shared/contracts/flashcards';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(FlashcardWriteSchema, body);
      if (!parsed.ok) return parsed.result;
      return createCard(parsed.data);
    },
  }
);
