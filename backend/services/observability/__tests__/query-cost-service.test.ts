import { describe, expect, it, vi } from 'vitest';

import type {
  OriginSampleRow,
  QueryCostDeltaRow,
  QueryCostRepository,
} from '@/backend/repositories/observability/query-cost-repository';
import { QueryCostService } from '@/backend/services/observability/query-cost-service';

const delta = (reset_between: boolean): QueryCostDeltaRow => ({
  day_a: '2026-11-22',
  day_b: '2026-11-29',
  lens: 'mean',
  queryid: 2001,
  query: 'select notifications where user_id=$1',
  calls_a: 500,
  calls_b: 600,
  window_calls: 100,
  mean_a_ms: 5.91,
  mean_b_ms: 8.94,
  window_mean_ms: 23.09,
  window_total_ms: 2309,
  delta_ms: 3.03,
  is_new: false,
  stats_reset_a: '2026-07-18T08:00:00Z',
  stats_reset_b: '2026-07-18T08:00:00Z',
  dealloc_a: 16,
  dealloc_b: 16,
  reset_between,
});

const origin: OriginSampleRow = {
  day: '2026-11-29',
  hour: 14,
  window_seconds: 3600,
  requests: 1200,
  rps: 0.33,
  p50_ms: 42.1,
  p95_ms: 180.5,
  errors_5xx: 2,
  memory_mb: 912,
};

function repository(rows: QueryCostDeltaRow[]): QueryCostRepository {
  return {
    delta: vi.fn().mockResolvedValue(rows),
    originSince: vi.fn().mockResolvedValue([origin]),
  };
}

describe('the query cost report (ADR-0235)', () => {
  it('reads both halves for the same day window', async () => {
    const repo = repository([delta(false)]);
    const report = await new QueryCostService(repo).report({
      query: 'notifications',
      dayA: '2026-11-22',
      dayB: '2026-11-29',
    });

    expect(repo.delta).toHaveBeenCalledWith('notifications', '2026-11-22', '2026-11-29');
    expect(repo.originSince).toHaveBeenCalledWith('2026-11-22');
    expect(report).toEqual({
      dayA: '2026-11-22',
      dayB: '2026-11-29',
      query: 'notifications',
      deltas: [delta(false)],
      withheld: 0,
      origin: [origin],
    });
  });

  it('withholds a comparison across a reset instead of quoting its delta', async () => {
    const report = await new QueryCostService(repository([delta(false), delta(true)])).report({
      query: '',
      dayA: '2026-11-22',
      dayB: '2026-11-29',
    });

    expect(report.deltas).toEqual([delta(false)]);
    expect(report.withheld).toBe(1);
  });
});
