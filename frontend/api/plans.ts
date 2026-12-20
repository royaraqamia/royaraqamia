import type {
  LocalUsageActionKey,
  LocalUsageReportResult,
  MyPlan,
  PlanCaps,
  UsageState,
} from '@/shared/contracts/plans';
import { request } from '@/frontend/transport/http';

export async function getMyUsage(fresh = false): Promise<UsageState> {
  const data = await request<{ success: boolean; state: UsageState }>(
    fresh ? '/api/me/usage?fresh=1' : '/api/me/usage'
  );
  return data.state;
}

export async function getMyCaps(): Promise<PlanCaps> {
  const data = await request<{ success: boolean } & PlanCaps>('/api/me/caps');
  return {
    plan: data.plan,
    unlimited: data.unlimited,
    caps: data.caps,
    counters: data.counters,
  };
}

export async function getMyPlan(fresh = false, signal?: AbortSignal): Promise<MyPlan> {
  const data = await request<{ success: boolean } & MyPlan>(
    fresh ? '/api/me/plan?fresh=1' : '/api/me/plan',
    { signal }
  );
  return { state: data.state, limits: data.limits, activations: data.activations };
}

export interface LocalUsageReportEntry {
  clientEventId: string;
  actionKey: LocalUsageActionKey;
}

/**
 * Report the counters kept on the device. The server records each client event
 * at most once, so replaying a report after a lost response costs nothing.
 */
export async function reportLocalUsage(
  events: LocalUsageReportEntry[]
): Promise<LocalUsageReportResult> {
  const data = await request<{ success: boolean } & LocalUsageReportResult>('/api/me/usage/local', {
    method: 'POST',
    body: JSON.stringify({ events }),
    headers: { 'content-type': 'application/json' },
  });
  return {
    recorded: data.recorded,
    alreadyRecorded: data.alreadyRecorded,
    refused: data.refused,
    state: data.state,
  };
}
