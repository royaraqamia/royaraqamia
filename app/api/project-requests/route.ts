import {
  listProjectRequests,
  projectRequestSubmitRateLimitPolicy,
  submitProjectRequest,
} from '@/backend/controllers/project-requests';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = request.nextUrl;
      return listProjectRequests(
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
    limiters: { ip: (ip) => projectRequestSubmitRateLimitPolicy(ip) },
    handler: async ({ body, ip }) => submitProjectRequest(body ?? null, ip),
  }
);
