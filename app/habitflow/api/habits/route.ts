import { createHabit, deleteHabit, getHabits, updateHabit } from '@/backend/controllers/habitflow';
import { parseBody } from '@/backend/transport/request-body';
import { defineRoute } from '@/backend/transport/route';
import { HabitUpdateSchema, HabitWriteSchema } from '@/shared/contracts/habitflow';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => getHabits() }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(HabitWriteSchema, body);
      if (!parsed.ok) return parsed.result;
      return createHabit(parsed.data);
    },
  }
);

export const PUT = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => {
      const parsed = parseBody(HabitUpdateSchema, body);
      if (!parsed.ok) return parsed.result;
      return updateHabit(parsed.data);
    },
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ request, body }) => {
      const { searchParams } = new URL(request.url);
      const payload = body && typeof body === 'object' ? body : {};
      const updatedAt =
        typeof (payload as { updatedAt?: unknown }).updatedAt === 'string'
          ? (payload as { updatedAt: string }).updatedAt
          : undefined;
      return deleteHabit(searchParams.get('id'), updatedAt);
    },
  }
);
