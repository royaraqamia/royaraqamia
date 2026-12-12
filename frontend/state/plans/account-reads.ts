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
 * The account card's own read, always through the server's cache.
 *
 * The shell's page-load read takes the five-minute cache (`/api/me/usage`); a
 * member who opened this card is asking about the action they just took, so the
 * card and its reload pass `fresh=1`. The URL lives here rather than in
 * `frontend/api/plans.ts` because that module ships in the shell, and a
 * question only this page asks should not cost every route a byte.
 */
export async function readAccountUsage(signal?: AbortSignal): Promise<UsageState> {
  try {
    const data = await request<{ success: boolean; state: UsageState }>('/api/me/usage?fresh=1', {
      signal,
    });
    return data.state;
  } catch (error) {
    logger.error('Failed to load usage state', { error: String(error) });
    throw error;
  }
}

export async function readAccountPlan(signal?: AbortSignal): Promise<MyPlan> {
  try {
    return await getMyPlan(signal);
  } catch (error) {
    logger.error('Failed to load plan details', { error: String(error) });
    throw error;
  }
}
