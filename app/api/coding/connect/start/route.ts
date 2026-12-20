import { startCodingConnectHandler } from '@/backend/controllers/coding';
import { isSameOrigin } from '@/backend/transport/http';
import { forbidden } from '@/backend/transport/refusal';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      if (!isSameOrigin(request.headers)) {
        return forbidden();
      }
      return startCodingConnectHandler(identity);
    },
  }
);
