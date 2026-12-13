import { createTrainingCohort, listTrainingCohorts } from '@/backend/controllers/training-cohorts';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async ({ identity }) => listTrainingCohorts(identity) }
);

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) => createTrainingCohort(identity, body),
  }
);
