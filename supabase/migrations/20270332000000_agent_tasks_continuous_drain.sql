-- ============================================================
-- The scheduled task queue drains continuously and reports its backlog (#2676)
--
-- The daily five-row sweep could not keep up once more than five reminders or
-- tasks fell due in one day, and no reader could see the backlog because the
-- claim and the sweep result did not count what was still waiting. The HTTP
-- cron remains a fallback, but the long-lived turn worker now drains the queue
-- in bounded batches: reminders on their own lane, model-bearing runs on the
-- worker instead of inside a 60-second request.
--
-- `claim_agent_tasks` gains an optional kind filter so the two lanes never take
-- each other's rows, and orders reminders first when no filter is given so the
-- HTTP fallback cannot let a slow model run starve a due reminder. The claim
-- still locks one batch with `for update skip locked` and keeps the same
-- three-attempt lease.
--
-- `agent_task_backlog` is the one measurement both the tick responses and the
-- health check read: how many rows are due now and the oldest `next_run_at`
-- among them. A running row whose lease expired is due again, matching the
-- claim's own predicate.
--
-- Rollback:
--   drop function if exists public.agent_task_backlog(text[]);
--   drop function if exists public.claim_agent_tasks(integer, integer, text[]);
--   create function public.claim_agent_tasks(integer default 5, integer default 300) ...
--   revoke all on function public.claim_agent_tasks(integer, integer) ...
--   grant execute on function public.claim_agent_tasks(integer, integer) to service_role;
-- ============================================================

drop function if exists public.claim_agent_tasks(integer, integer);

create or replace function public.claim_agent_tasks(
  p_limit integer default 5,
  p_lease_seconds integer default 300,
  p_kinds text[] default null
)
returns setof public.agent_tasks
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_token uuid := gen_random_uuid();
begin
  return query
  with due as (
    select t.id
      from public.agent_tasks t
      join public.users u on u.id = t.user_id
     where t.next_run_at is not null
       and t.next_run_at <= now()
       and t.attempts < 3
       and (p_kinds is null or t.kind = any (p_kinds))
       and coalesce(u.agent_tasks_paused, false) = false
       and (
         t.status = 'active'
         or (
           t.status = 'running'
           and (t.lease_expires_at is null or t.lease_expires_at < now())
         )
       )
     order by
       case when t.kind = 'reminder' then 0 else 1 end,
       t.next_run_at
     limit greatest(1, least(p_limit, 25))
     for update of t skip locked
  )
  update public.agent_tasks t
     set status = 'running',
         lease_token = v_token,
         lease_expires_at =
           now() + make_interval(secs => greatest(30, least(p_lease_seconds, 3600))),
         attempts = t.attempts + 1
    from due
   where t.id = due.id
  returning t.*;
end;
$$;

revoke all on function public.claim_agent_tasks(integer, integer, text[])
  from public, anon, authenticated;
grant execute on function public.claim_agent_tasks(integer, integer, text[])
  to service_role;

comment on function public.claim_agent_tasks(integer, integer, text[]) is
  'Claims up to p_limit due scheduled tasks under a lease, optionally filtered by kind. Reminders are claimed first so a slow model run cannot starve them. Service role only.';

create or replace function public.agent_task_backlog(p_kinds text[] default null)
returns table (
  due_count bigint,
  oldest_due_at timestamptz
)
language sql
stable
security definer
set search_path = 'public'
as $$
  select
    count(*)::bigint as due_count,
    min(t.next_run_at) as oldest_due_at
    from public.agent_tasks t
    join public.users u on u.id = t.user_id
   where t.next_run_at is not null
     and t.next_run_at <= now()
     and t.attempts < 3
     and (p_kinds is null or t.kind = any (p_kinds))
     and coalesce(u.agent_tasks_paused, false) = false
     and (
       t.status = 'active'
       or (
         t.status = 'running'
         and (t.lease_expires_at is null or t.lease_expires_at < now())
       )
     );
$$;

revoke all on function public.agent_task_backlog(text[]) from public, anon, authenticated;
grant execute on function public.agent_task_backlog(text[]) to service_role;

comment on function public.agent_task_backlog(text[]) is
  'The due-task backlog: count and oldest next_run_at, optionally filtered by kind. Service role only.';
