import { createUsageService } from '@/backend/config/plans';
import { PlanTargetNotFoundError } from '@/backend/services/plans/usage-service';
import { zodFieldErrors } from '@/backend/shared/zod-field-errors';
import type { AdminIdentity } from '@/backend/transport/admin-handler';
import { mapHandlerError } from '@/backend/transport/authenticated-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import {
  ActivatePlanSchema,
  AdminPlansQuerySchema,
  GrantTurnTopupSchema,
} from '@/shared/contracts/plans';

/**
 * The Admin Console's plans page. Reading is one paginated RPC over
 * `public.users`; writing is a manual 30-day grant, because money moves
 * off-system and an operator is the one who confirms it arrived (ADR-0006,
 * ADR-0075).
 */
export async function listPlanUsers(
  _identity: AdminIdentity,
  query: {
    search?: string;
    page?: number | string;
    pageSize?: number | string;
  }
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = AdminPlansQuerySchema.safeParse(query);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'معايير البحث غير صالحة' });
      }

      const service = createUsageService();
      const [page, settings, limits, counters] = await Promise.all([
        service.listUsers(parsed.data),
        service.getSettings(),
        service.listLimits(),
        service.listCounters(),
      ]);

      return jsonResult(200, { success: true, ...page, settings, limits, counters });
    },
    { whenFailed: { success: false, error: 'تعذّر تحميل قائمة الاشتراكات.' } }
  );
}

export async function activateUserPlan(
  identity: AdminIdentity,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = ActivatePlanSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'تحقّق من بيانات التفعيل.',
          fieldErrors: zodFieldErrors(parsed.error),
        });
      }

      const activation = await createUsageService().activate(parsed.data, identity.userId);
      return jsonResult(200, { success: true, activation });
    },
    {
      mapError: (error) =>
        error instanceof PlanTargetNotFoundError
          ? jsonResult(404, { success: false, error: error.message })
          : null,
      whenFailed: { success: false, error: 'تعذّر تفعيل الاشتراك.' },
    }
  );
}

/** A manual $5 Top-Up Pack: turns are credited, the plan itself is unchanged. */
export async function grantTurnTopup(_identity: AdminIdentity, body: unknown): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = GrantTurnTopupSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'تحقّق من بيانات حزمة الأدوار الإضافية.',
          fieldErrors: zodFieldErrors(parsed.error),
        });
      }

      const topup = await createUsageService().grantTopup(parsed.data);
      return jsonResult(200, { success: true, topup });
    },
    {
      mapError: (error) =>
        error instanceof PlanTargetNotFoundError
          ? jsonResult(404, { success: false, error: error.message })
          : null,
      whenFailed: { success: false, error: 'تعذّر منح الأدوار الإضافية.' },
    }
  );
}
