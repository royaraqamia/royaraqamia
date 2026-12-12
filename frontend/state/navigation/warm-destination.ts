import { isConnectionAffordable } from '@/frontend/shared/connection-budget';
import type { PrefetchHandle } from '@/frontend/state/cached-read';

/**
 * The destinations whose first read can be warmed, and the warms in flight
 * (#2400).
 *
 * This module is loaded inside the gesture, never with the chrome: the bar is
 * root chrome, and a destination's read code must not ride every primary route
 * (ADR-0268's budget rule). What the bar keeps is one dynamic import and a call.
 *
 * The policy is the same as the route prefetch's:
 *
 * - **Intent only.** A pointer, a focus or a press starts the warm; nothing in
 *   the viewport does.
 * - **A guest has nothing to authorize.** No session id means no request.
 * - **A metered connection is not asked.** `saveData` and `2g` are the member
 *   saying no to bytes they did not request (ADR-0230).
 * - **A new gesture supersedes the last one.** The member reaching for another
 *   destination means the previous warm is bytes nothing will paint, so it is
 *   aborted. `cancelDestinationWarms` does the same when the bar leaves a
 *   primary screen.
 * - **A destination with no read is not here.** `/community`, the following
 *   feed and a profile are server-rendered, so their data is the route fetch
 *   itself, not a warmable read.
 */
type Warm = (userId: string) => Promise<PrefetchHandle | null>;

const WARMS: Record<string, Warm> = {
  '/account': async (userId) => {
    const { warmAccountUsage } = await import('@/frontend/state/plans/warm-account-usage');
    return warmAccountUsage(userId);
  },
};

const active = new Map<string, PrefetchHandle>();

const IDLE_HANDLE: PrefetchHandle = { abort: () => undefined, settled: Promise.resolve() };

/**
 * Starts the destination's first read, or leaves the one already in flight.
 *
 * The placeholder claims the slot before the lazy read module resolves, so a
 * pointer enter followed by a press in the same tick cannot start two warms.
 */
export function warmDestination(href: string, userId: string | null): void {
  if (!userId || !isConnectionAffordable()) return;

  const warm = WARMS[href];
  // A gesture for the destination already warming is the same intent twice.
  if (warm && active.has(href)) return;

  // Any other gesture supersedes the last warm, including one for a destination
  // with no read of its own: the member is reaching somewhere else, so the
  // previous request is bytes nothing will paint.
  for (const [previous, handle] of active) {
    handle.abort();
    active.delete(previous);
  }

  if (!warm) return;

  active.set(href, IDLE_HANDLE);

  void warm(userId)
    .then((handle) => {
      if (!handle) {
        active.delete(href);
        return;
      }
      active.set(href, handle);
      void handle.settled.then(() => {
        if (active.get(href) === handle) active.delete(href);
      });
    })
    .catch(() => active.delete(href));
}

/**
 * Aborts every warm except `keepHref`'s — the destination the member actually
 * navigated to, whose mount is about to consume it. Called on a pathname change
 * and when the bar leaves a primary screen.
 */
export function cancelDestinationWarms(keepHref?: string): void {
  for (const [href, handle] of active) {
    if (href === keepHref) continue;
    handle.abort();
    active.delete(href);
  }
}

/** Forgets every in-flight warm without aborting it. Tests use it between cases. */
export function resetDestinationWarms(): void {
  active.clear();
}
