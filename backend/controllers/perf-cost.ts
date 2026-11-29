import { createQueryCostService } from '@/backend/config/observability';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { PerfCostQuerySchema } from '@/shared/contracts/perf-cost';

/**
 * The data surface behind the cost dashboard (#2036, ADR-0235): day A vs day B
 * query means and the origin's request rate, latency and memory, from the same
 * service role that writes the samples. No client role has a grant on either
 * table, so the read is gated by the same secret as the other internal jobs.
 */
export async function getQueryCostReport(
  headers: Headers,
  searchParams: URLSearchParams
): Promise<HttpResult> {
  if (!isCronAuthorized(headers)) {
    return jsonResult(401, { success: false, error: 'غير مصرح' }, { headers: NO_STORE });
  }

  const parsed = PerfCostQuerySchema.safeParse({
    query: searchParams.get('query') ?? '',
    dayA: searchParams.get('dayA') ?? '',
    dayB: searchParams.get('dayB') ?? '',
  });
  if (!parsed.success) {
    return jsonResult(
      400,
      { success: false, error: 'invalid cost window', issues: parsed.error.issues },
      { headers: NO_STORE }
    );
  }

  try {
    const report = await createQueryCostService().report(parsed.data);
    return jsonResult(200, { success: true, ...report }, { headers: NO_STORE });
  } catch (error) {
    return jsonResult(
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : 'تعذّر قراءة عيّنات الأداء',
      },
      { headers: NO_STORE }
    );
  }
}
