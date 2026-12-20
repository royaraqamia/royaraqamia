import { setHabitLogKind } from '@/backend/controllers/habitflow';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { HabitLogKindWriteSchema } from '@/shared/contracts/habitflow';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(HabitLogKindWriteSchema, body);
      if (!parsed.ok) return parsed.result;
      return setHabitLogKind(parsed.data);
    },
  }
);
