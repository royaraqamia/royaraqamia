import { isConnectionAffordable } from '@/frontend/shared/connection-budget';

/**
 * Whether this connection can afford the returning reader's warm-up (ADR-0230).
 *
 * A browser that has opened نور once fetches the panel's chunk while the page
 * is idle, so the next tap opens a conversation that is already parsed
 * (ADR-0150). That chunk carries the composer and the editor — about 200 KB
 * gzip — and it lands on every screen, on every visit. A fair trade on a
 * broadband link, a bad one for a member who told the browser their connection
 * is metered: `saveData` is that statement, and `2g`/`slow-2g` are the estimate
 * a browser without it still gives.
 *
 * The pure rule lives in `frontend/shared/connection-budget.ts` because the
 * homepage spends idle bytes for the same member and answers the same question;
 * this module keeps the assistant's name for it.
 */
export {
  connectionAffordsWarmUp,
  type ConnectionBudget,
} from '@/frontend/shared/connection-budget';

export function warmUpIsAffordable(): boolean {
  return isConnectionAffordable();
}
