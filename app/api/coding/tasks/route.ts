import { createCodingTask, listCodingTasks } from '@/backend/controllers/coding';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';
import { defineRoute } from '@/backend/transport/route';
import { CodingTaskListQuerySchema, CreateCodingTaskSchema } from '@/shared/contracts/coding-agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = defineRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const parsed = CodingTaskListQuerySchema.safeParse(
        Object.fromEntries(request.nextUrl.searchParams.entries())
      );
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' });
      }
      return listCodingTasks(identity, parsed.data);
    },
  }
);

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, request, body }) => {
      if (!isSameOrigin(request.headers)) {
        return forbidden();
      }
      const parsed = CreateCodingTaskSchema.safeParse(body ?? null);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' });
      }
      return createCodingTask(identity, parsed.data);
    },
  }
);
