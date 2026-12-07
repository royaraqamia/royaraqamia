import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { guardRepositoryMethods, repositoryFailure } from '@/backend/shared/repository-error';

/** A delta row exactly as `db_query_cost_delta` returns it. */
export interface QueryCostDeltaRow {
  day_a: string;
  day_b: string;
  lens: string;
  queryid: number;
  query: string;
  calls_a: number;
  calls_b: number;
  /** Calls added between the two days: the window's denominator. */
  window_calls: number;
  mean_a_ms: number;
  mean_b_ms: number;
  /** Window time per call, which is what the lens is ranked on. */
  window_mean_ms: number;
  /** Database time spent in the window. */
  window_total_ms: number;
  /** The change in the shape's own average; null when the shape is new. */
  delta_ms: number | null;
  /** No row on day A: first appearance, not a dropped comparison. */
  is_new: boolean;
  stats_reset_a: string;
  stats_reset_b: string;
  dealloc_a: number;
  dealloc_b: number;
  reset_between: boolean;
}

/** One hourly origin observation, as stored by `origin-metrics.yml`. */
export interface OriginSampleRow {
  day: string;
  hour: number;
  window_seconds: number;
  requests: number;
  rps: number;
  p50_ms: number;
  p95_ms: number;
  errors_5xx: number;
  memory_mb: number | null;
}

export interface QueryCostRepository {
  delta(query: string, dayA: string, dayB: string): Promise<QueryCostDeltaRow[]>;
  originSince(day: string): Promise<OriginSampleRow[]>;
}

/** The read is telemetry, never a hot path: bound it like the beacon's write. */
export const QUERY_COST_READ_TIMEOUT_MS = 4_000;

const ORIGIN_COLUMNS = 'day,hour,window_seconds,requests,rps,p50_ms,p95_ms,errors_5xx,memory_mb';

export function createQueryCostRepository(supabase: SupabaseClient<Database>): QueryCostRepository {
  return guardRepositoryMethods<QueryCostRepository>({
    async delta(query, dayA, dayB) {
      const { data, error } = await supabase
        .rpc('db_query_cost_delta', { p_query: query, p_day_a: dayA, p_day_b: dayB })
        .abortSignal(AbortSignal.timeout(QUERY_COST_READ_TIMEOUT_MS));
      if (error) throw repositoryFailure('queryCost.delta', error);
      return (data ?? []) as QueryCostDeltaRow[];
    },

    async originSince(day) {
      const { data, error } = await supabase
        .from('origin_samples')
        .select(ORIGIN_COLUMNS)
        .gte('day', day)
        .order('day', { ascending: true })
        .order('hour', { ascending: true })
        .order('window_seconds', { ascending: true })
        .limit(1000)
        .abortSignal(AbortSignal.timeout(QUERY_COST_READ_TIMEOUT_MS));
      if (error) throw repositoryFailure('queryCost.originSince', error);
      return (data ?? []) as OriginSampleRow[];
    },
  });
}
