'use client';

import { getMyPlan } from '@/frontend/api/plans';
import { request } from '@/frontend/transport/http';
import { logger } from '@/frontend/shared/logger';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import type { MyPlan, UsageState } from '@/shared/contracts/plans';

/**
 * The account card's own read, always through the server's cache.
 *
 * The shell's page-load read takes the five-minute cache (`/api/me/usage`); a
 * member who opened this card is asking about the action they just took, so the
 * card and its reload pass `fresh=1`. The URL lives here rather than in
 * `frontend/api/plans.ts` because that module ships in the shell, and a
 * question only this page asks should not cost every route a byte.
 */
async function getFreshUsage(): Promise<UsageState> {
  const data = await request<{ success: boolean; state: UsageState }>('/api/me/usage?fresh=1');
  return data.state;
}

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
    key: 'account:usage',
    read: async () => {
      try {
        return await getFreshUsage();
      } catch (error) {
        logger.error('Failed to load usage state', { error: String(error) });
        throw error;
      }
    },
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
    failed: usage.failed,
    reload: usage.refresh,
  };
}

/** The plan page's data: allowance plus the grant history. */
export function useMyPlan(enabled: boolean) {
  const { identity } = useLocalIdentity();
  const plan = useCachedRead<MyPlan>({
    identity,
    key: 'account:plan',
    read: async () => {
      try {
        return await getMyPlan();
      } catch (error) {
        logger.error('Failed to load plan details', { error: String(error) });
        throw error;
      }
    },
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
