import { listMemberPresence } from '@/backend/controllers/community';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import { defineRoute } from '@/backend/transport/route';

/** The ids a roster request carries, or `undefined` for a malformed body. */
function memberIdsOf(body: unknown): unknown {
  if (body === null || typeof body !== 'object') return undefined;
  return (body as { memberIds?: unknown }).memberIds;
}

/**
 * The visible roster's online members, read when the list opens (ADR 0262).
 * A POST because the ids are a set, and `no-store` in the controller because
 * presence belongs to one visitor and must never enter the public cache.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ body }) => listMemberPresence(memberIdsOf(body)),
  }
);
