'use client';

/**
 * The read cache's own measurement (#2406, #2407): which tier painted the copy
 * the member saw, how old it was, and how often there was nothing to paint.
 *
 * It is a counter, not a ledger. Nothing here names a screen, an identity or a
 * member — the tier and the age are the decision the launch budget splits on,
 * and they are all that leaves the device (ADR-0284's rule about the launch
 * report applies to these fields too).
 */

/** The tiers a first paint can come from. `network` is a paint, not a hit. */
export type ReadCacheTier = 'bootstrap' | 'memory' | 'snapshot' | 'durable' | 'network';

export interface ReadCachePaint {
  tier: ReadCacheTier;
  /** `Date.now() - updatedAt` at the moment of the paint. */
  ageMs: number;
}

export interface ReadCacheTelemetry {
  /** Paints that had a copy to show, by the tier it came from. */
  paints: Record<ReadCacheTier, number>;
  /** Reads that painted nothing and asked the network instead. */
  misses: number;
  /** The most recent paint, which is what a launch report quotes. */
  last: ReadCachePaint | null;
}

const counters: ReadCacheTelemetry = {
  paints: { bootstrap: 0, memory: 0, snapshot: 0, durable: 0, network: 0 },
  misses: 0,
  last: null,
};

/** One paint, from the tier that supplied it and the copy's own stamp. */
export function noteCachePaint(tier: ReadCacheTier, updatedAt: number, now = Date.now()): void {
  counters.paints[tier] += 1;
  counters.last = { tier, ageMs: Math.max(0, Math.round(now - updatedAt)) };
}

/** One read with no copy on the device: the one case a skeleton is allowed. */
export function noteCacheMiss(): void {
  counters.misses += 1;
}

/** A copy of the counters, so a reader cannot mutate the record it reports. */
export function readCacheTelemetry(): ReadCacheTelemetry {
  return {
    paints: { ...counters.paints },
    misses: counters.misses,
    last: counters.last ? { ...counters.last } : null,
  };
}

/** Drops every counter. The sign-out purge and tests use it. */
export function resetCacheTelemetry(): void {
  counters.paints = { bootstrap: 0, memory: 0, snapshot: 0, durable: 0, network: 0 };
  counters.misses = 0;
  counters.last = null;
}
