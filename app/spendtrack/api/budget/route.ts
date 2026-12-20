import { deleteBudget, getBudget, setBudget } from '@/backend/controllers/spendtrack';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request }) => {
      const { searchParams } = new URL(request.url);
      return getBudget(
        searchParams.get('month') ?? '',
        searchParams.get('categoryId') ?? undefined
      );
    },
  }
);

export const PUT = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) => setBudget((body ?? {}) as Record<string, unknown>),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ request, body }) => {
      const { searchParams } = new URL(request.url);
      return deleteBudget(
        searchParams.get('month') ?? '',
        searchParams.get('categoryId') ?? undefined,
        (body ?? {}) as Record<string, unknown>
      );
    },
  }
);
