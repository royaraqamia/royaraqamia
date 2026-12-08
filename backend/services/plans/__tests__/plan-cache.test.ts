import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearPlanCache,
  readCachedCaps,
  readCachedUsageState,
  writeCachedCaps,
  writeCachedUsageState,
} from '@/backend/services/plans/plan-cache';
import type { PlanCaps, UsageState } from '@/shared/contracts/plans';

const STATE = {
  plan: 'free',
  unlimited: false,
  expiresAt: null,
  topupRemaining: 0,
  counters: [],
} as unknown as UsageState;

const CAPS = { plan: 'free', unlimited: false, caps: {}, counters: [] } as unknown as PlanCaps;

describe('plan cache', () => {
  beforeEach(() => {
    clearPlanCache();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers a second read inside the five minutes', () => {
    writeCachedUsageState('u-1', STATE);
    vi.setSystemTime(new Date('2026-12-08T00:04:59.000Z'));

    expect(readCachedUsageState('u-1')).toBe(STATE);
  });

  it('stops answering once the five minutes have passed', () => {
    writeCachedUsageState('u-1', STATE);
    vi.setSystemTime(new Date('2026-12-08T00:05:01.000Z'));

    expect(readCachedUsageState('u-1')).toBeNull();
  });

  it('keeps the counters and the caps of one account apart', () => {
    writeCachedUsageState('u-1', STATE);
    writeCachedCaps('u-1', CAPS);

    expect(readCachedUsageState('u-1')).toBe(STATE);
    expect(readCachedCaps('u-1')).toBe(CAPS);
    expect(readCachedUsageState('u-2')).toBeNull();
    expect(readCachedCaps('u-2')).toBeNull();
  });

  it('drops everything on demand, so a test starts from the same instance it would here', () => {
    writeCachedUsageState('u-1', STATE);
    writeCachedCaps('u-1', CAPS);
    clearPlanCache();

    expect(readCachedUsageState('u-1')).toBeNull();
    expect(readCachedCaps('u-1')).toBeNull();
  });
});
