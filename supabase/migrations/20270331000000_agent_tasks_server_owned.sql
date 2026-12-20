-- ============================================================
-- Make the scheduler's columns of public.agent_tasks server-owned (#2633)
--
-- An agent task is a scheduled run, so its budget, ceiling, status, attempt
-- count, lease and result are the scheduler's state, not member content. The
-- table-wide INSERT/UPDATE grants to `authenticated` let the row's owner write
-- every one of those columns directly through the Data API: a forged `budget`
-- passed the runner's pre-run check, and a reset `attempts` defeated the
-- three-attempt lease.
--
-- Membership still owns what they typed and when it runs: the prompt, schedule,
-- zone and next_run_at may be updated on their own row through the existing
-- owner RLS policy, exactly as `public.categories.is_default` was taken away
-- while the editor columns stayed writable. Creation is a SECURITY DEFINER RPC
-- because every scheduler column has to be set from the server's own values:
-- `budget` (zero for a reminder, the server's per-run ceiling otherwise),
-- `tier_ceiling = 1`, `status = 'active'`, `attempts = 0`, a null lease, and
-- `created_by = 'member'`. The row is always the caller's own (`auth.uid()`),
-- never a `user_id` supplied in the payload.
--
-- `service_role` keeps its full grant, so the drain and the operator console
-- are unchanged; the column grants do not affect a SECURITY DEFINER function,
-- which writes as its owner.
--
-- Rollback:
--   drop function if exists public.create_agent_task(text, text, text, text, timestamptz);
--   revoke update (prompt, schedule, timezone, next_run_at) on public.agent_tasks from authenticated;
--   grant insert, update on public.agent_tasks to authenticated;
-- ============================================================

-- ============================================================
-- The member's writable surface
-- ============================================================

revoke insert, update on public.agent_tasks from authenticated;

-- The member still edits the sentence, schedule and zone of their own task
-- under the owner policy. No scheduler column is in this list.
grant update (prompt, schedule, timezone, next_run_at)
  on public.agent_tasks to authenticated;

-- ============================================================
-- The one member creation path
-- ============================================================

-- A reminder spends nothing; any other kind starts at the server's per-run
-- budget (AGENT_TASK_MEMBER_DAY_BUDGET in backend/shared/domain/agent-task.ts).
-- The runner clamps this against the remaining member-day and deployment-day
-- budgets before the first provider call.
create or replace function public.create_agent_task(
  p_kind text,
  p_prompt text,
  p_schedule text,
  p_timezone text,
  p_next_run_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_user_id uuid := auth.uid();
  v_budget jsonb;
  v_id uuid;
begin
  if v_user_id is null then
    raise exception 'authentication required'
      using errcode = '42501';
  end if;

  v_budget := case
    when p_kind = 'reminder'
      then jsonb_build_object('tokens', 0, 'toolCalls', 0, 'remoteCalls', 0)
    else jsonb_build_object('tokens', 60000, 'toolCalls', 30, 'remoteCalls', 10)
  end;

  insert into public.agent_tasks (
    user_id,
    kind,
    prompt,
    schedule,
    timezone,
    next_run_at,
    tier_ceiling,
    budget,
    status,
    attempts,
    lease_token,
    lease_expires_at,
    last_run_at,
    last_result,
    created_by
  )
  values (
    v_user_id,
    p_kind,
    p_prompt,
    p_schedule,
    p_timezone,
    p_next_run_at,
    1,
    v_budget,
    'active',
    0,
    null,
    null,
    null,
    null,
    'member'
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.create_agent_task(text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_agent_task(text, text, text, text, timestamptz)
  to authenticated;
