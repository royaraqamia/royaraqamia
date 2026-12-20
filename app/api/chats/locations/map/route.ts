import { getChatLocationMap } from '@/backend/controllers/chat';
import { defineStreamRoute } from '@/backend/transport/route';

/**
 * One location card's map (ADR-0267). `messageId` draws a stored point;
 * `latitude`/`longitude` draw the point a member is about to send. Both answer
 * only to an active member of the conversation the query names.
 */
export const GET = defineStreamRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => getChatLocationMap(identity, request),
  }
);
