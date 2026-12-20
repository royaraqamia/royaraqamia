import {
  listTrainingApplications,
  submitTrainingApplication,
  trainingApplicationRateLimitPolicy,
} from '@/backend/controllers/training';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = request.nextUrl;
      return listTrainingApplications(
        identity,
        Number(searchParams.get('page') ?? '1') || 1,
        Number(searchParams.get('pageSize') ?? '20') || 20,
        searchParams.get('status'),
        searchParams.get('search')
      );
    },
  }
);

export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => trainingApplicationRateLimitPolicy(ip) },
    whenLimited: (message) => jsonResult(429, { success: false, error: message }),
    handler: async ({ body, ip }) => submitTrainingApplication(body ?? null, ip),
  }
);
