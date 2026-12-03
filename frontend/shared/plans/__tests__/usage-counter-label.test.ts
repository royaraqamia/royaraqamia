import { describe, expect, it } from 'vitest';
import { PLAN_CARD_COPY } from '@/frontend/ui/account/plan-card-copy';
import type { UsageCounterState } from '@/shared/contracts/plans';
import { usageCounterLabel, usageCounterWindowLabel } from '../usage-counter-label';

function counter(window: UsageCounterState['window']): UsageCounterState {
  return {
    key: 'chat.agent.turn',
    label: 'سؤال للمساعد الذكي',
    window,
    used: 0,
    cap: 300,
    remaining: 300,
  };
}

describe('usageCounterLabel', () => {
  it('names the window from the copy source, so two windows read differently', () => {
    const daily = usageCounterLabel(counter('daily'));
    const monthly = usageCounterLabel(counter('monthly'));

    expect(daily).toBe(`سؤال للمساعد الذكي ${PLAN_CARD_COPY.dailyWindowLabel}`);
    expect(monthly).toBe(`سؤال للمساعد الذكي ${PLAN_CARD_COPY.monthlyWindowLabel}`);
    expect(daily).not.toBe(monthly);
  });

  it('leaves a lifetime count without a window word', () => {
    expect(usageCounterWindowLabel('lifetime')).toBeNull();
    expect(usageCounterLabel(counter('lifetime'))).toBe('سؤال للمساعد الذكي');
  });
});
