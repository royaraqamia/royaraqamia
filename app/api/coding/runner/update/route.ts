import {
  authenticateCodingRunner,
  codingBearerToken,
  updateRunnerTask,
} from '@/backend/controllers/coding';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';
import { CodingRunnerUpdateSchema } from '@/shared/contracts/coding-agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateCodingRunner(request.headers),
    handler: async ({ request, body }) => {
      const parsed = CodingRunnerUpdateSchema.safeParse(body ?? null);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' });
      }
      return updateRunnerTask(codingBearerToken(request.headers) ?? '', parsed.data);
    },
  }
);
