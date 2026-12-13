import { createPostFromArtifact } from '@/backend/controllers/blogpress';
import { CONTENT_BODY_MAX_BYTES } from '@/backend/transport/json-body';
import { defineRoute } from '@/backend/transport/route';

/**
 * The artifact door of the community (#1952): a note or an assistant answer is
 * turned into a draft by the id it is known by, and the server reads the text.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ identity, body }) =>
      createPostFromArtifact(identity, body as Record<string, unknown> | null),
  }
);
