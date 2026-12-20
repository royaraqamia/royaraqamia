import { createDeckShare, getDeckShare } from '@/backend/controllers/flashcards';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { DeckShareCreateSchema } from '@/shared/contracts/flashcards';

/** The owner's link for one deck: read it, or create/rotate it. */
export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) =>
      getDeckShare(new URL(request.url).searchParams.get('deckId') ?? ''),
  }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(DeckShareCreateSchema, body);
      if (!parsed.ok) return parsed.result;
      return createDeckShare(parsed.data);
    },
  }
);
