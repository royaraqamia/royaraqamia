/**
 * A one-shot hand-off between two idle spenders on the same page (ADR-0251).
 *
 * The homepage warms the chunks of the tabs beside the one on screen, and the
 * assistant's launcher warms its panel for a returning reader (ADR-0150,
 * ADR-0230). Both would otherwise start in the same idle period and race for
 * the link, so the smaller, page-specific download has to go first.
 *
 * The signal is a latch rather than an event: a listener that arrives after the
 * mark still resolves, which an event fired before `useEffect` would miss. A
 * timeout keeps a page that never marks — a door with nothing to warm that
 * crashed before its effect ran — from stranding the other spender.
 */
export interface IdleBudget {
  /** The page's own idle work is done; the next spender may start. */
  markSettled: () => void;
  /** Resolves on the mark, or at the timeout if it never comes. */
  whenSettled: (timeoutMs?: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 4_000;

export function createIdleBudget(timeoutMs: number = DEFAULT_TIMEOUT_MS): IdleBudget {
  let settled = false;
  const waiting = new Set<{ resolve: () => void; timer: ReturnType<typeof setTimeout> | null }>();

  function markSettled(): void {
    if (settled) return;
    settled = true;
    for (const waiter of waiting) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.resolve();
    }
    waiting.clear();
  }

  function whenSettled(waitMs: number = timeoutMs): Promise<void> {
    if (settled) return Promise.resolve();

    return new Promise<void>((resolve) => {
      const waiter = { resolve, timer: null as ReturnType<typeof setTimeout> | null };
      waiter.timer = setTimeout(() => {
        waiting.delete(waiter);
        resolve();
      }, waitMs);
      waiting.add(waiter);
    });
  }

  return { markSettled, whenSettled };
}

/** The homepage door's idle work: the one the assistant waits for on `/`. */
export const doorIdleBudget = createIdleBudget();
