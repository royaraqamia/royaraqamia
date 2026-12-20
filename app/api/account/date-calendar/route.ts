import { saveDateCalendar } from '@/backend/controllers/account-date-calendar';
import { defineRoute } from '@/backend/transport/route';

/** `PATCH /api/account/date-calendar`: the account's one calendar choice. */
export const PATCH = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      saveDateCalendar(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
