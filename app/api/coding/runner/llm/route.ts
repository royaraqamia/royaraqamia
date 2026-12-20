import {
  authenticateCodingRunner,
  codingBearerToken,
  llmForRunner,
} from '@/backend/controllers/coding';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';
import { CodingRunnerLlmRequestSchema } from '@/shared/contracts/coding-agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The model name, base URL and key come from the deployment, never from the
 * runner's body: the schema is strict and the control plane owns the key.
 */
export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateCodingRunner(request.headers),
    handler: async ({ request, body }) => {
      const parsed = CodingRunnerLlmRequestSchema.safeParse(body ?? null);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' });
      }
      return llmForRunner(codingBearerToken(request.headers) ?? '', parsed.data);
    },
  }
);
