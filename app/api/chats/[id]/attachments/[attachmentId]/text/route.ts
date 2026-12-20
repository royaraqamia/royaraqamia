import { getChatAttachmentText } from '@/backend/controllers/chat';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type AttachmentParams = { id: string; attachmentId: string };

function defineAttachmentRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, AttachmentParams, RouteOutcome>
) {
  return defineRoute<F, AttachmentParams>(facts, options);
}

/**
 * The viewer's text for one document. Same two ids as the signed-URL route,
 * same membership check, and no bytes leave the server: only the extractor's
 * bounded words. A file that is not a document is refused before its object is
 * downloaded.
 */
export const GET = defineAttachmentRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) =>
      getChatAttachmentText(identity, params.id, params.attachmentId),
  }
);
