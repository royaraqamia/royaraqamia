import { PLAN_CARD_COPY } from '@/frontend/ui/account/plan-card-copy';
import type { UsageWindow } from '@/shared/contracts/plans';

/** The part of a counter a label needs: its own words and, when known, its window. */
export interface LabeledCounter {
  label: string;
  window?: UsageWindow;
}

/**
 * The window word a counted action is shown with, from the plan card's copy
 * source. One function owns the mapping so the admin console and any other
 * consumer of `counters` cannot invent a second spelling (audit #2165). A
 * lifetime count has no window to name.
 */
export function usageCounterWindowLabel(window: UsageWindow | undefined): string | null {
  switch (window) {
    case 'daily':
      return PLAN_CARD_COPY.dailyWindowLabel;
    case 'monthly':
      return PLAN_CARD_COPY.monthlyWindowLabel;
    default:
      return null;
  }
}

/** One counter's row label, with its window word where it has one. */
export function usageCounterLabel(counter: LabeledCounter): string {
  const windowLabel = usageCounterWindowLabel(counter.window);
  return windowLabel ? `${counter.label} ${windowLabel}` : counter.label;
}
