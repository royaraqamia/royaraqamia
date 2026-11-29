import type {
  OriginSampleRow,
  QueryCostDeltaRow,
  QueryCostRepository,
} from '@/backend/repositories/observability/query-cost-repository';
import type { PerfCostQuery } from '@/shared/contracts/perf-cost';

export interface QueryCostReport {
  dayA: string;
  dayB: string;
  query: string;
  /** Deltas whose two samples share a clock. A reset is withheld, not quoted. */
  deltas: QueryCostDeltaRow[];
  withheld: number;
  origin: OriginSampleRow[];
}

/**
 * The dashboard's one surface for the two halves of "what happens at 10x"
 * (#2036, ADR-0235). The day A vs day B numbers come from stored samples, and a
 * comparison that crossed a reset or an eviction never reaches the reader as a
 * number: it is counted so the caller knows why a shape disappeared.
 */
export class QueryCostService {
  constructor(private readonly repository: QueryCostRepository) {}

  async report(params: PerfCostQuery): Promise<QueryCostReport> {
    const [rows, origin] = await Promise.all([
      this.repository.delta(params.query, params.dayA, params.dayB),
      this.repository.originSince(params.dayA),
    ]);
    const deltas = rows.filter((row) => !row.reset_between);
    return {
      dayA: params.dayA,
      dayB: params.dayB,
      query: params.query,
      deltas,
      withheld: rows.length - deltas.length,
      origin,
    };
  }
}
