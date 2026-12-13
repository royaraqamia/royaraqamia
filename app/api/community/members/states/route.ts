import { listMemberFollowStates } from '@/backend/controllers/community';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import { defineRoute } from '@/backend/transport/route';

/** The ids a roster request carries, or `undefined` for a malformed body. */
function memberIdsOf(body: unknown): unknown {
  if (body === null || typeof body !== 'object') return undefined;
  return (body as { memberIds?: unknown }).memberIds;
}

/**
 * The cached hub's per-viewer follow states, read at paint time. It is a POST
 * because the ids are a set, and `no-store` in the controller because the answer
 * belongs to one visitor and must not enter the public document's cache.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ body }) => listMemberFollowStates(memberIdsOf(body)),
  }
);
