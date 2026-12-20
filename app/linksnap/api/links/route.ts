import { deleteLink, listLinks, updateLink } from '@/backend/controllers/linksnap';
import { defineRoute } from '@/backend/transport/route';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    door: 'either',
    handler: async ({ request }) => listLinks(request.headers.get('Authorization')),
  }
);

export const PATCH = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    door: 'either',
    handler: async ({ request, body }) =>
      updateLink(
        request.headers.get('Authorization'),
        (body ?? {}) as {
          code?: unknown;
          newCode?: unknown;
          originalUrl?: unknown;
          expiresAt?: unknown;
          password?: unknown;
          updatedAt?: unknown;
          deletedAt?: unknown;
        }
      ),
  }
);

export const DELETE = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    door: 'either',
    handler: async ({ request, body }) => {
      const { searchParams } = new URL(request.url);
      const payload = body && typeof body === 'object' ? (body as { updatedAt?: unknown }) : {};
      return deleteLink(
        request.headers.get('Authorization'),
        searchParams.get('code'),
        typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined
      );
    },
  }
);
