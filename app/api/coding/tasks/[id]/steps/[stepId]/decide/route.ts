import { decideCodingStep } from '@/backend/controllers/coding';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';
import { DecideCodingStepSchema } from '@/shared/contracts/coding-agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type StepParams = { id: string; stepId: string };

function defineStepRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, StepParams, RouteOutcome>
) {
  return defineRoute<F, StepParams>(facts, options);
}

export const POST = defineStepRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, request, params, body }) => {
      if (!isSameOrigin(request.headers)) {
        return forbidden();
      }
      const parsed = DecideCodingStepSchema.safeParse(body ?? null);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' });
      }
      return decideCodingStep(identity, params.id, params.stepId, parsed.data);
    },
  }
);
