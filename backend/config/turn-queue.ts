import { env } from '@/backend/config/env';
import type { TurnQueueConfig } from '@/shared/contracts/turn-queue';

/**
 * The deployment's turn admission values (#2007). A turn spends most of its
 * life waiting on the provider, so the pool is bounded by provider rate limits,
 * the search and transcription vendors and the memory of one in-flight
 * context — not by CPU. Sixteen is the VPS starting point; raising it needs a
 * measurement. The daily pool is the meter; these numbers only shape the queue.
 */
export function turnQueueConfig(): TurnQueueConfig {
  const poolSize = env.turnPoolSize;
  return {
    poolSize,
    // An unset bound follows the pool: a small deployment still holds a small
    // burst, and a large pool cannot silently build an unbounded queue.
    queueMax: env.turnQueueMax || Math.max(64, poolSize * 8),
    alertPct: env.turnAlertPct,
    metricsMs: env.turnMetricsIntervalMs,
  };
}
