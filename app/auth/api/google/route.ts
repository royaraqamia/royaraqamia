import { signInWithGoogle } from '@/backend/controllers/auth';
import { defineRoute } from '@/backend/transport/route';

export const POST = defineRoute(
  { who: 'public', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ body }) =>
      signInWithGoogle(
        body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {}
      ),
  }
);
