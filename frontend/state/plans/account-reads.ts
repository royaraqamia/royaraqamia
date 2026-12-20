import { getMyPlan } from '@/frontend/api/plans';
import { request } from '@/frontend/transport/http';
import { logger } from '@/frontend/shared/logger';
import type { MyPlan, UsageState } from '@/shared/contracts/plans';

/**
 * The account card's two reads, shared by the mounted hooks and the intent
 * warm (#2400).
 *
 * They live here, not in `use-my-plan.ts`, because the warm module is a lazy
 * chunk loaded on a gesture: it must not pull React and the hook wiring in with
 * the one request it starts. The keys are here for the same reason — a warm
 * that guessed a different key would fill a tier the hook never reads.
 */
export const ACCOUNT_USAGE_KEY = 'account:usage';
export const ACCOUNT_PLAN_KEY = 'account:plan';

/**
 * The account card's own read, through the server's cache on mount/focus.
 *
 * Automatic revalidation takes the five-minute cache (`/api/me/usage`); only a
 * member's explicit reload passes `fresh=true`, asking about the action they
 * just took. The URL lives here rather than in `frontend/api/plans.ts` because
 * that module ships in the shell, and a question only this page asks should not
 * cost every route a byte.
 */
export async function readAccountUsage(signal?: AbortSignal, fresh = false): Promise<UsageState> {
  try {
    const data = await request<{ success: boolean; state: UsageState }>(
      fresh ? '/api/me/usage?fresh=1' : '/api/me/usage',
      { signal }
    );
    return data.state;
  } catch (error) {
    logger.error('Failed to load usage state', { error: String(error) });
    throw error;
  }
}

/** The plan page's one read: allowance, counters and grant history together. */
export async function readAccountPlan(signal?: AbortSignal, fresh = false): Promise<MyPlan> {
  try {
    return await getMyPlan(fresh, signal);
  } catch (error) {
    logger.error('Failed to load plan details', { error: String(error) });
    throw error;
  }
}
