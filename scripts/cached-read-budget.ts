/**
 * The cached-read revisit budget (#2406).
 *
 * The launch, tap and paint gates measure a document and a local mutation. A
 * cached screen has its own promise (ADR-0268): a tap on a destination the
 * device has already painted reaches that screen's content without waiting for
 * the network and without a skeleton standing in for it.
 *
 * `perf/cached-read-budget.json` names the surfaces the gate covers and the
 * budget. `e2e/cached-revisit.spec.ts` visits each one, leaves it, throttles the
 * connection to Slow 3G and taps back; the Time to Content is recorded and this
 * module decides whether the p95 is within budget and whether a loading skeleton
 * reappeared. Like `scripts/paint-budget.ts` this is pure, so its decisions are
 * unit-tested without a browser.
 */

export interface CachedSurface {
  /** A stable row name, used in the report and the measurement file. */
  id: string;
  /** The destination the tap opens. */
  path: string;
  /** Whether the row needs the signed-in test account. */
  auth: boolean;
  /** A selector that is present only once the painted copy is on screen. */
  content: string;
  /** The surface's loading skeleton, or the pending frame that stands in for it. */
  skeleton: string;
  /** Overrides the file's ceiling for this row, when its route is heavier. */
  ceilingMs?: number;
  /** The primary tab the row belongs to, when it is one of the four. */
  primary?: boolean;
  /** A short note for the report, when the row needs one. */
  note?: string;
}

export interface CachedReadBudget {
  version: number;
  /** Revisit samples per surface; the percentile is taken over these. */
  runs: number;
  /** Nearest-rank percentile, 95 in the committed file. */
  percentile: number;
  /** The warm-device design target, in milliseconds. */
  targetP95Ms: number;
  /** The CI ceiling, in milliseconds — noise headroom over the target. */
  ceilingMs: number;
  notes?: string;
  surfaces: CachedSurface[];
}

export interface CachedRevisitMeasurement {
  samples: number[];
  skeletonSeen: boolean;
}

/** Nearest-rank percentile: the value at or above which `pct` of samples sit. */
export function percentile(values: number[], pct: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((pct / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))] ?? null;
}

/** The ceiling a surface is held to: its own override, or the file's. */
export function ceilingForSurface(budget: CachedReadBudget, surface: CachedSurface): number {
  return surface.ceilingMs ?? budget.ceilingMs;
}

/**
 * Everything wrong with one surface's revisit samples.
 *
 * A missing sample is a failure, not a skip: the row declared a budget, so a
 * surface that could not be reached or never painted its content is the exact
 * silence the gate exists to break. A skeleton seen at any frame during the
 * revisit fails the row even when the number is fast — the wait the cache exists
 * to remove came back.
 */
export function evaluateCachedRevisit({
  budget,
  surface,
  measurement,
}: {
  budget: CachedReadBudget;
  surface: CachedSurface;
  measurement: CachedRevisitMeasurement;
}): string[] {
  const violations: string[] = [];

  if (measurement.skeletonSeen) {
    violations.push(
      `${surface.id}: a loading skeleton appeared on the cached revisit (${surface.skeleton})`
    );
  }

  if (measurement.samples.length === 0) {
    violations.push(`${surface.id}: no cached revisit samples were measured`);
    return violations;
  }

  const p95 = percentile(measurement.samples, budget.percentile);
  if (p95 === null) {
    violations.push(`${surface.id}: no cached-revisit p${budget.percentile} could be computed`);
    return violations;
  }

  const ceiling = ceilingForSurface(budget, surface);
  if (p95 > ceiling) {
    violations.push(
      `${surface.id}: tap to cached content p${budget.percentile} is ${p95} ms, over the ${ceiling} ms ceiling`
    );
  }

  return violations;
}

/** One table for the log and the artifact, passing or failing. */
export function formatCachedReport({
  budget,
  measurements,
}: {
  budget: CachedReadBudget;
  measurements: Record<string, CachedRevisitMeasurement>;
}): string[] {
  const lines = [`surface             p${budget.percentile}     skeleton`];
  for (const surface of budget.surfaces) {
    const row = measurements[surface.id];
    const p95 = row ? percentile(row.samples, budget.percentile) : null;
    const skeleton = row ? (row.skeletonSeen ? 'SEEN' : 'none') : '—';
    lines.push(
      `${surface.id.padEnd(19)} ${p95 === null ? '—' : `${p95} ms`}`.padEnd(31) + skeleton
    );
  }
  return lines;
}
