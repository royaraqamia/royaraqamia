import { listConsultationPackages } from '@/backend/controllers/consultation';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async () => listConsultationPackages(),
  }
);
