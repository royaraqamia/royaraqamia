import {
  listRetainers,
  retainerSubmitRateLimitPolicy,
  submitRetainer,
} from '@/backend/controllers/retainers';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = request.nextUrl;
      return listRetainers(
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
    limiters: { ip: (ip) => retainerSubmitRateLimitPolicy(ip) },
    handler: async ({ body, ip }) => submitRetainer(body ?? null, ip),
  }
);
