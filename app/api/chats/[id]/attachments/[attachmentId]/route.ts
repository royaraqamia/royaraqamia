import { getChatAttachment } from '@/backend/controllers/chat';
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
 * One attachment of one thread. The id alone would not say which thread the
 * caller opened, and the two ids together are what the table's RLS answers:
 * an attachment of another conversation is not found, never signed.
 */
export const GET = defineAttachmentRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      getChatAttachment(
        identity,
        params.id,
        params.attachmentId,
        request.nextUrl.searchParams.get('download') === '1'
      ),
  }
);
