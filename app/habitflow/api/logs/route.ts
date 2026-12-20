import { getLogs, toggleLog } from '@/backend/controllers/habitflow';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { HabitLogWriteSchema } from '@/shared/contracts/habitflow';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => {
      const { searchParams } = new URL(request.url);
      return getLogs(searchParams.get('startDate'), searchParams.get('endDate'));
    },
  }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(HabitLogWriteSchema, body);
      if (!parsed.ok) return parsed.result;
      return toggleLog(parsed.data);
    },
  }
);
