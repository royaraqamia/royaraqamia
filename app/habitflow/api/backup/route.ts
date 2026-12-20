import { exportBackup, restoreBackup } from '@/backend/controllers/habitflow';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => exportBackup() }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  { handler: async ({ body }) => restoreBackup(body ?? null) }
);
