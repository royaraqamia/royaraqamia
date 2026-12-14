'use client';

import type { PlanCatalog } from '@/shared/contracts/plans';
import { request } from '@/frontend/transport/http';

/** The device tier's key for the public plan catalogue (#2507). */
export const PLAN_CATALOG_KEY = 'plans:catalog';

/**
 * The pricing and subscribe documents' catalogue read.
 *
 * The server pages call `loadPlanCatalog`; the app target has no server, so it
 * reads the same object from `/api/plans/catalog` and keeps it in the read
 * cache. The price and the ceilings both come from that one answer.
 */
export async function readPlanCatalog(signal?: AbortSignal): Promise<PlanCatalog> {
  const result = await request<{ success: boolean; catalog: PlanCatalog }>('/api/plans/catalog', {
    signal,
  });
  return result.catalog;
}
