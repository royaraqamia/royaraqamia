import { listOpenTrainingCohorts } from '@/backend/controllers/training-cohorts';
import { defineRoute } from '@/backend/transport/route';

/** Public: open cohorts a student may ask for. Advisory seat counts only. */
export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async () => listOpenTrainingCohorts(),
  }
);
