/** The athkar contract's values, apart from its schemas. */

import type { AthkarPeriod } from './athkar';

/**
 * The Athkar reader's content, as `data/athkar/*.json` stores it.
 *
 * The text is a fixed asset, so it is validated once at build time
 * (`backend/loaders/athkar.ts`) rather than defended against at request time:
 * a malformed entry fails `next build` instead of rendering half a page.
 *
 * `repeat` is the count the narration states for that dhikr, and it is the
 * target the reader counts to. It is not a "suggested" number — the UI clamps at
 * it.
 */
export const ATHKAR_PERIODS = ['morning', 'evening'] as const;

export const ATHKAR_PERIOD_LABELS: Record<AthkarPeriod, string> = {
  morning: 'الصَّباح',
  evening: 'المساء',
};
