import type {
  ActivatePlanInput,
  ActivationResult,
  AdminPlansQuery,
  AdminUserUsagePage,
  PlanLimit,
  PlanSettings,
  TurnTopupInput,
  UsageLimit,
} from '@/shared/contracts/plans';
import { request } from '@/frontend/transport/http';

export interface AdminPlansResult extends AdminUserUsagePage {
  settings: PlanSettings;
  limits: PlanLimit[];
  counters: UsageLimit[];
}

export async function fetchPlanUsers(query: AdminPlansQuery): Promise<AdminPlansResult> {
  const params = new URLSearchParams({
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.search) params.set('search', query.search);

  return request<AdminPlansResult>(`/api/admin/plans?${params.toString()}`);
}

export async function activatePlan(input: ActivatePlanInput): Promise<ActivationResult> {
  const data = await request<{ success: boolean; activation: ActivationResult }>(
    '/api/admin/plans/activate',
    { method: 'POST', body: JSON.stringify(input) }
  );
  return data.activation;
}

export async function grantTurnTopup(input: TurnTopupInput): Promise<{ id: string }> {
  const data = await request<{ success: boolean; topup: { id: string } }>(
    '/api/admin/plans/topup',
    { method: 'POST', body: JSON.stringify(input) }
  );
  return data.topup;
}
