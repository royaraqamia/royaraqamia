import { createUsageService } from '@/backend/config/plans';
import { checkRateLimitApi } from '@/backend/middleware/http';
import { withAuthenticatedUser } from '@/backend/transport/session-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import {
  readCachedCaps,
  readCachedUsageState,
  writeCachedCaps,
  writeCachedUsageState,
} from '@/backend/services/plans/plan-cache';
import { PLAN_CARD_SERVER_COPY } from '@/backend/services/plans/plan-card-copy';
import {
  LocalUsageReportSchema,
  MyPlanResponseSchema,
  MyUsageResponseSchema,
} from '@/shared/contracts/plans';

/**
 * The signed-in user's own counted actions: plan, each counter against its cap,
 * and when the daily ones return. The account card reads it; nothing here
 * mutates anything.
 *
 * `fresh` is the account card's own reload: it skips the instance's five-minute
 * cache, because a member who pressed the button is asking about the write they
 * just made. The shell's page-load read takes the cache.
 */
export async function getMyUsage(fresh = false): Promise<HttpResult> {
  return withAuthenticatedUser(
    async (identity) => {
      const cached = fresh ? null : readCachedUsageState(identity.userId);
      const state = cached ?? (await createUsageService().state(identity.userId));
      if (!cached) writeCachedUsageState(identity.userId, state);
      // Parsed rather than spread: this is the shape the app decodes, so a
      // state that drifts from the contract fails here instead of on a device.
      return jsonResult(200, MyUsageResponseSchema.parse({ success: true, state }));
    },
    { whenFailed: { success: false, error: 'تعذّر تحميل استهلاكك.' } }
  );
}

/**
 * The standing caps for the account's current plan. The offline client caches
 * them so a create can be refused on the device, before an intent the server is
 * certain to reject joins the Outbox (ADR-0075).
 *
 * Resolving the caps reads the same usage state the counters body does, so this
 * answer shares that five-minute cache: the pair is two requests, one read.
 */
export async function getMyCaps(): Promise<HttpResult> {
  return withAuthenticatedUser(
    async (identity) => {
      const cached = readCachedCaps(identity.userId);
      const caps = cached ?? (await createUsageService().caps(identity.userId));
      if (!cached) writeCachedCaps(identity.userId, caps);
      return jsonResult(200, { success: true, ...caps });
    },
    { whenFailed: { success: false, error: 'تعذّر تحميل حدود الخطَّة.' } }
  );
}

/**
 * Reconciliation for actions a device counted itself — a scan, a surah read
 * today. Each event carries a client id, so a retried report is charged once.
 */
export async function reportLocalUsage(body: unknown): Promise<HttpResult> {
  return withAuthenticatedUser(
    async (identity) => {
      const parsed = LocalUsageReportSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'تقرير الاستخدام غير صالح.' });
      }

      const rateLimited = await checkRateLimitApi({
        key: `usage-report:${identity.userId}`,
        limit: 20,
        windowMs: 10 * 60 * 1000,
        failClosed: true,
        message: 'كثرت تقارير الاستخدام. أعد المحاولة بعد قليل.',
      });
      if (rateLimited) return rateLimited;

      const result = await createUsageService().reportLocalUsage(identity.userId, parsed.data);
      return jsonResult(200, { success: true, ...result });
    },
    { whenFailed: { success: false, error: 'تعذّر تسجيل الاستخدام.' } }
  );
}

/**
 * The account's plan page data: the current allowance and the activation
 * history, including the amount and method the operator recorded.
 *
 * The state read shares the five-minute cache seam with `/api/me/usage`, so a
 * page that opens inside the window resolves `get_usage_counters` once. A
 * member's explicit reload passes `fresh` to bypass it once.
 *
 * Parsed rather than spread: the app decodes this body through a generated type,
 * so a service that drifts from the contract fails here instead of on a device
 * (ADR-0098).
 */
export async function getMyPlan(fresh = false): Promise<HttpResult> {
  return withAuthenticatedUser(
    async (identity) => {
      const cached = fresh ? null : readCachedUsageState(identity.userId);
      const plan = await createUsageService().myPlan(identity.userId, cached);
      if (!cached) writeCachedUsageState(identity.userId, plan.state);
      return jsonResult(200, MyPlanResponseSchema.parse({ success: true, ...plan }));
    },
    { whenFailed: { success: false, error: PLAN_CARD_SERVER_COPY.failed } }
  );
}
