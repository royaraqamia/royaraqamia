'use client';

import { useCallback, useRef } from 'react';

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
  const freshRef = useRef(false);
  const read = useCallback((signal?: AbortSignal) => {
    const fresh = freshRef.current;
    freshRef.current = false;
    return readAccountUsage(signal, fresh);
  }, []);
  const usage = useCachedRead<UsageState>({
    identity,
    key: ACCOUNT_USAGE_KEY,
    read,
    enabled,
    // A plan and its counters are one small object; the synchronous snapshot is
    // enough for the next open, and the durable tier is left to the lists that
    // need it.
    persist: false,
    revalidateOn: ['mount', 'focus'],
  });
  const refresh = usage.refresh;
  // Only an explicit reload asked by the member bypasses the server cache; a
  // mount or focus revalidation takes the cached state path.
  const reload = useCallback(() => {
    freshRef.current = true;
    try {
      return refresh();
    } finally {
      freshRef.current = false;
    }
  }, [refresh]);

  return {
    state: usage.data,
    loading: usage.isLoading,
    fresh: usage.isFresh,
    refreshing: usage.isRefreshing,
    failed: usage.failed,
    reload,
  };
}

/** The plan page's data: allowance plus the grant history. */
export function useMyPlan(enabled: boolean) {
  const { identity } = useLocalIdentity();
  const freshRef = useRef(false);
  const read = useCallback((signal?: AbortSignal) => {
    const fresh = freshRef.current;
    freshRef.current = false;
    return readAccountPlan(signal, fresh);
  }, []);
  const plan = useCachedRead<MyPlan>({
    identity,
    key: ACCOUNT_PLAN_KEY,
    read,
    enabled,
    // One small object; the synchronous snapshot is enough for the next open.
    persist: false,
    revalidateOn: ['mount', 'focus'],
  });
  const refresh = plan.refresh;
  const reload = useCallback(() => {
    freshRef.current = true;
    try {
      return refresh();
    } finally {
      freshRef.current = false;
    }
  }, [refresh]);

  return {
    plan: plan.data,
    loading: plan.isLoading,
    failed: plan.failed,
    reload,
  };
}

/**
 * The plan page's one read: `/api/me/plan` already carries `state.counters`,
 * so the page draws the plan, the AI bars and the history from that one body
 * instead of mounting a second usage read.
 */
export function usePlanPage(enabled: boolean) {
  const plan = useMyPlan(enabled);

  return {
    plan: plan.plan,
    loading: plan.loading,
    failed: plan.failed,
    reload: plan.reload,
  };
}
