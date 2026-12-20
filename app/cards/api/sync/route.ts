import { syncFlashcards } from '@/backend/controllers/flashcards';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => syncFlashcards(new URL(request.url).searchParams),
  }
);
