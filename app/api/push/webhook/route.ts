import { authenticatePushWebhook, webhookPush } from '@/backend/controllers/push';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    authenticate: authenticatePushWebhook,
    handler: async ({ body }) => webhookPush(body ?? {}),
  }
);
