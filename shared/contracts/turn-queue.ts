import type { TurnWaitingBand } from '@/shared/contracts/chat';

/**
 * Admission numbers shared by the configuration that reads them and the
 * services that obey them (#2007, ADR-0233 decision 6). Services receive an
 * instance; only `backend/config` knows where the deployment's values come
 * from, so no service types a pool size into its own code.
 */

/** A Free member may have two turns in flight; a Pro member four. */
export const TURN_CONCURRENCY = Object.freeze({ free: 2, pro: 4 });

export interface TurnQueueConfig {
  /** Turns executed at once by one runner process. */
  poolSize: number;
  /** Queued + running turns accepted before the POST answers 429. */
  queueMax: number;
  /** Project ceiling percentage that logs a warning and alerts the operator. */
  alertPct: number;
  /** Interval of the runner's one queue-depth and timing line. */
  metricsMs: number;
}

/** A wrong digit is worse than no digit (ADR-0172's slot). */
export function waitingBand(queued: number, poolSize: number): TurnWaitingBand {
  if (queued <= poolSize) return 'soon';
  if (queued <= poolSize * 3) return 'queued';
  return 'long';
}
