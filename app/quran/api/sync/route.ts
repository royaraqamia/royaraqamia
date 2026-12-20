import { syncQuran } from '@/backend/controllers/quran';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => syncQuran(new URL(request.url).searchParams),
  }
);
