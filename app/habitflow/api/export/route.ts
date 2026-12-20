import { exportHabitsCsv } from '@/backend/controllers/habitflow';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => exportHabitsCsv() }
);
