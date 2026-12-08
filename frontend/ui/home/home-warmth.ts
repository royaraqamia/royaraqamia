import { isConnectionAffordable } from '@/frontend/shared/connection-budget';
import { doorIdleBudget } from '@/frontend/shared/idle-budget';
import type { HomeServiceKey } from '@/shared/contracts/home-services-catalog';

import { HOME_SURFACE_CHUNKS } from './home-surface-chunks';

/**
 * The door's idle budget: the chunks of the tabs a member is about to open
 * (ADR-0151, ADR-0251).
 *
 * The surface under the strip is a lazy chunk, so the first tap on a tab costs
 * a chunk request before the app can mount. The door therefore spends its idle
 * time on the chunks it is most likely to need next — the selected tab's
 * neighbours, and whatever a pointer or a focus reaches for — and stops there:
 * the rest wait for the tap. Warming the whole strip was rejected, because the
 * heaviest apps (HabitFlow, SpendTrack) would then ride on every visit for a
 * member who came back for the Quran.
 *
 * `warmTabs` settles `doorIdleBudget` after the last chunk in the queue, which
 * is the hand-off to the other idle spender on this page: the assistant panel's
 * returning-reader warm-up is about 200 KB gzip (ADR-0150, ADR-0230), and it
 * used to start in the same idle period as the tab chunk, so the two raced for
 * the same link and the tab the member actually tapped arrived second.
 *
 * The queue is serial on purpose — one chunk at a time — so a warm cannot
 * occupy the main thread with several parses at once. A chunk that fails is
 * dropped and the queue moves on; React's own boundary still tries on mount.
 */
export interface HomeWarmthDeps {
  /** Loads one surface's chunk. Resolves when the module is parsed or rejects. */
  load: (key: HomeServiceKey) => Promise<unknown>;
  /** Whether this connection can afford bytes nobody asked for (ADR-0230). */
  affordable: () => boolean;
  /** Called once the door's idle work is done, or when there is none. */
  settle: () => void;
  /** A hidden document has no next tap worth preparing for. */
  hidden?: () => boolean;
}

export interface HomeWarmth {
  /** Prepare one tab: the pointer's hover, the keyboard's focus, a tap. */
  warmTab: (key: HomeServiceKey) => void;
  /** Prepare an ordered set and then hand the idle budget over. */
  warmTabs: (keys: readonly HomeServiceKey[]) => void;
}

function defaultHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/** The seam: the app uses one instance, a test builds its own with stub deps. */
export function createHomeWarmth({
  load,
  affordable,
  settle,
  hidden = defaultHidden,
}: HomeWarmthDeps): HomeWarmth {
  let queue: Promise<void> = Promise.resolve();
  const asked = new Set<HomeServiceKey>();

  function enqueue(keys: readonly HomeServiceKey[]): Promise<void> {
    for (const key of keys) {
      if (asked.has(key)) continue;
      asked.add(key);

      queue = queue
        .then(() => {
          if (hidden()) return undefined;
          return load(key);
        })
        .then(() => undefined)
        .catch(() => undefined);
    }

    return queue;
  }

  function warmTab(key: HomeServiceKey): void {
    if (!affordable()) return;
    void enqueue([key]);
  }

  function warmTabs(keys: readonly HomeServiceKey[]): void {
    if (keys.length === 0 || !affordable()) {
      settle();
      return;
    }

    void enqueue(keys).then(settle);
  }

  return { warmTab, warmTabs };
}

/** The door's one warm-up. */
export const homeWarmth = createHomeWarmth({
  load: (key) => HOME_SURFACE_CHUNKS[key](),
  affordable: isConnectionAffordable,
  settle: doorIdleBudget.markSettled,
});
