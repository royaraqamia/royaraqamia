import { uploadMedia } from '@/backend/controllers/blogpress';
import { POST_IMAGE_MAX_BYTES } from '@/backend/services/blogpress/media-service';
import { isSameOrigin } from '@/backend/transport/http';
import { forbidden } from '@/backend/transport/refusal';
import { defineRoute } from '@/backend/transport/route';

/**
 * One image for a post (#1691). The multipart ceiling is the descriptor's; the
 * same-origin check stays in the handler because it is the request's CSRF
 * property, not a credential.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'multipart', telemetry: 'none' },
  {
    bodyMaxBytes: POST_IMAGE_MAX_BYTES,
    handler: async ({ identity, body, request }) => {
      if (!isSameOrigin(request.headers)) return forbidden();
      return uploadMedia(identity, body, request.headers);
    },
  }
);
