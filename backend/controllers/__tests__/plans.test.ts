import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getState: vi.fn(),
  getOwnedItemStates: vi.fn(),
  listActivations: vi.fn(),
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: async () => ({ user: { id: 'user-1', email: 'member@example.com' }, client: {} }),
  });
});

vi.mock('@/backend/config/plans', async () => {
  const { UsageService } = await import('@/backend/services/plans/usage-service');
  return {
    createUsageService: () =>
      new UsageService({
        getState: (...args: unknown[]) => mocks.getState(...args),
        getOwnedItemStates: (...args: unknown[]) => mocks.getOwnedItemStates(...args),
        listActivations: (...args: unknown[]) => mocks.listActivations(...args),
      } as never),
  };
});

import { getMyPlan, getMyUsage } from '@/backend/controllers/plans';
import { clearPlanCache } from '@/backend/services/plans/plan-cache';
import type { UsageState } from '@/shared/contracts/plans';

const STATE: UsageState = {
  plan: 'free',
  unlimited: false,
  expiresAt: null,
  counters: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  clearPlanCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-20T00:00:00.000Z'));
  mocks.getState.mockResolvedValue(STATE);
  mocks.getOwnedItemStates.mockResolvedValue([]);
  mocks.listActivations.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the plan and usage reads share one cached state', () => {
  it('resolves get_usage_counters once per cache window across both routes', async () => {
    expect((await getMyPlan()).status).toBe(200);
    expect((await getMyUsage()).status).toBe(200);
    expect((await getMyPlan()).status).toBe(200);

    expect(mocks.getState).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-20T00:05:01.000Z'));
    expect((await getMyPlan()).status).toBe(200);
    expect(mocks.getState).toHaveBeenCalledTimes(2);
  });

  it('bypasses the cache once on an explicit plan reload only', async () => {
    expect((await getMyPlan()).status).toBe(200);
    expect((await getMyPlan()).status).toBe(200);
    expect(mocks.getState).toHaveBeenCalledTimes(1);

    expect((await getMyPlan(true)).status).toBe(200);
    expect(mocks.getState).toHaveBeenCalledTimes(2);
  });

  it('bypasses the cache once on an explicit usage reload only', async () => {
    expect((await getMyPlan()).status).toBe(200);
    expect((await getMyUsage()).status).toBe(200);
    expect(mocks.getState).toHaveBeenCalledTimes(1);

    expect((await getMyUsage(true)).status).toBe(200);
    expect(mocks.getState).toHaveBeenCalledTimes(2);
  });
});
