import { resolveMentionHandles } from '@/backend/controllers/mentions';
import { defineRoute } from '@/backend/transport/route';

/**
 * The batch a rendered screen asks before it decides which `@handle` is a link
 * (ADR-0192). A body rather than a query string because the list is a render's
 * own, and `POST` because a variable-length list in a URL is a cache key nobody
 * can bound.
 *
 * It reads nothing about the caller: a handle is public, the answer is the
 * directory's own, and a guest may ask.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'none', body: 'json', telemetry: 'none' },
  { handler: async ({ body }) => resolveMentionHandles(body ?? null) }
);
