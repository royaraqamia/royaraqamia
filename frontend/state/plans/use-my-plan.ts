'use client';

import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import type { MyPlan, UsageState } from '@/shared/contracts/plans';
import {
  ACCOUNT_PLAN_KEY,
  ACCOUNT_USAGE_KEY,
  readAccountPlan,
  readAccountUsage,
} from './account-reads';

/**
 * The signed-in account's allowance. `enabled` is false for a visitor and while
 * the session is resolving, so the card never issues a request it knows will be
 * answered 401 and never flashes an empty state at a guest.
 *
 * The last answer is painted from the device before the fresh read: a plan does
 * not change between two opens of the same card, and the server remains the
 * authority for every action the card links to.
 */
export function useMyUsage(enabled: boolean) {
  const { identity } = useLocalIdentity();
  const usage = useCachedRead<UsageState>({
    identity,
    key: ACCOUNT_USAGE_KEY,
    read: readAccountUsage,
    enabled,
    // A plan and its counters are one small object; the synchronous snapshot is
    // enough for the next open, and the durable tier is left to the lists that
    // need it.
    persist: false,
    revalidateOn: ['mount', 'focus'],
  });

  return {
    state: usage.data,
    loading: usage.isLoading,
    fresh: usage.isFresh,
    refreshing: usage.isRefreshing,
    failed: usage.failed,
    reload: usage.refresh,
  };
}

/** The plan page's data: allowance plus the grant history. */
export function useMyPlan(enabled: boolean) {
  const { identity } = useLocalIdentity();
  const plan = useCachedRead<MyPlan>({
    identity,
    key: ACCOUNT_PLAN_KEY,
    read: readAccountPlan,
    enabled,
    // One small object; the synchronous snapshot is enough for the next open.
    persist: false,
    revalidateOn: ['mount', 'focus'],
  });

  return {
    plan: plan.data,
    loading: plan.isLoading,
    failed: plan.failed,
    reload: plan.refresh,
  };
}

/**
 * The plan page's two reads: the plan body and the counted actions body. They
 * fail apart, so one hook hands both to the page without tying the plan's one
 * door to the counters request. A failed counters read leaves `usage` null and
 * the page draws the plan and its standing bar without a daily block.
 */
export function usePlanPage(enabled: boolean) {
  const plan = useMyPlan(enabled);
  const usage = useMyUsage(enabled);

  return {
    plan: plan.plan,
    loading: plan.loading,
    failed: plan.failed,
    reload: plan.reload,
    usage: usage.state,
  };
}
