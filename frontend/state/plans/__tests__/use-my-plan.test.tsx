import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MyPlan, UsageState } from '@/shared/contracts/plans';

const mocks = vi.hoisted(() => ({
  readAccountUsage: vi.fn(),
  readAccountPlan: vi.fn(),
  refresh: vi.fn(),
  lastOptions: null as {
    key: string;
    read: (signal?: AbortSignal) => Promise<unknown>;
  } | null,
}));

vi.mock('@/frontend/state/cached-read', () => ({
  useCachedRead: (options: { key: string; read: (signal?: AbortSignal) => Promise<unknown> }) => {
    mocks.lastOptions = options;
    return {
      data: null,
      isLoading: false,
      isFresh: false,
      isRefreshing: false,
      failed: false,
      refresh: mocks.refresh,
    };
  },
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({ identity: 'user:u1' }),
}));

vi.mock('@/frontend/state/plans/account-reads', () => ({
  ACCOUNT_USAGE_KEY: 'account:usage',
  ACCOUNT_PLAN_KEY: 'account:plan',
  readAccountUsage: mocks.readAccountUsage,
  readAccountPlan: mocks.readAccountPlan,
}));

import { ACCOUNT_PLAN_KEY, ACCOUNT_USAGE_KEY } from '@/frontend/state/plans/account-reads';
import { useMyPlan, useMyUsage, usePlanPage } from '../use-my-plan';

const USAGE: UsageState = { plan: 'free', unlimited: false, expiresAt: null, counters: [] };
const PLAN: MyPlan = { state: USAGE, limits: [], activations: [] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.lastOptions = null;
  mocks.refresh.mockImplementation(() => mocks.lastOptions?.read() ?? Promise.resolve());
  mocks.readAccountUsage.mockResolvedValue(USAGE);
  mocks.readAccountPlan.mockResolvedValue(PLAN);
});

describe('usePlanPage', () => {
  it('mounts one plan read and no usage read', async () => {
    const { result } = renderHook(() => usePlanPage(true));

    expect(mocks.lastOptions?.key).toBe(ACCOUNT_PLAN_KEY);
    expect(mocks.readAccountUsage).not.toHaveBeenCalled();
    expect('usage' in result.current).toBe(false);

    await act(async () => {
      await mocks.lastOptions?.read();
    });

    expect(mocks.readAccountPlan).toHaveBeenCalledWith(undefined, false);
    expect(mocks.readAccountUsage).not.toHaveBeenCalled();
  });
});

describe('account reads freshness', () => {
  it('sends the usage read through the cache unless the member reloads explicitly', async () => {
    const { result } = renderHook(() => useMyUsage(true));

    expect(mocks.lastOptions?.key).toBe(ACCOUNT_USAGE_KEY);
    await act(async () => {
      await mocks.lastOptions?.read();
    });
    expect(mocks.readAccountUsage).toHaveBeenLastCalledWith(undefined, false);

    await act(async () => {
      await result.current.reload();
    });
    expect(mocks.readAccountUsage).toHaveBeenLastCalledWith(undefined, true);

    await act(async () => {
      await mocks.lastOptions?.read();
    });
    expect(mocks.readAccountUsage).toHaveBeenLastCalledWith(undefined, false);
  });

  it('bypasses the server cache once on an explicit plan reload only', async () => {
    const { result } = renderHook(() => useMyPlan(true));

    expect(mocks.lastOptions?.key).toBe(ACCOUNT_PLAN_KEY);
    await act(async () => {
      await mocks.lastOptions?.read();
    });
    expect(mocks.readAccountPlan).toHaveBeenLastCalledWith(undefined, false);

    await act(async () => {
      await result.current.reload();
    });
    expect(mocks.readAccountPlan).toHaveBeenLastCalledWith(undefined, true);
  });
});
