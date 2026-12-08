/**
 * Whether this connection can afford a prefetch nobody asked for (ADR-0230).
 *
 * Two doors spend idle bytes on a member's behalf: the assistant warms its
 * panel (ADR-0150) and the homepage warms the tabs beside the one on screen.
 * Both are a fair trade on a broadband link and a bad one for a member who told
 * the browser their connection is metered: `saveData` is that statement, and
 * `2g`/`slow-2g` are the estimate a browser without it still gives.
 *
 * Nothing is taken away. A tap still fetches the chunk; it just no longer
 * arrives before the member asks for it.
 */
export type ConnectionBudget = {
  saveData?: boolean | null;
  effectiveType?: string | null;
};

const EXPENSIVE_EFFECTIVE_TYPES = new Set(['slow-2g', '2g']);

/** The pure seam, so a gate is tested without a browser's network stack. */
export function connectionAffordsWarmUp(connection: ConnectionBudget | null | undefined): boolean {
  if (!connection) return true;
  if (connection.saveData === true) return false;
  return !EXPENSIVE_EFFECTIVE_TYPES.has(connection.effectiveType ?? '');
}

/** The browser's own answer; a browser that reports no connection is not gated. */
export function isConnectionAffordable(): boolean {
  const connection = (navigator as Navigator & { connection?: ConnectionBudget | null }).connection;
  return connectionAffordsWarmUp(connection);
}
