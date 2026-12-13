import { bulkPostsAction } from '@/backend/controllers/blogpress';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, body }) =>
      bulkPostsAction(identity, (body ?? {}) as Record<string, unknown>),
  }
);
