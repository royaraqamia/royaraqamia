import { syncNotes } from '@/backend/controllers/notes';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => syncNotes(new URL(request.url).searchParams),
  }
);
