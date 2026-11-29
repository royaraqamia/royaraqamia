-- ============================================================
-- The lease, the run record and the two stops (ADR-0184 decisions 2, 6 and 7,
-- #1444)
--
-- `public.agent_tasks` is the row a run is claimed from (#1443). This migration
-- adds the three things that make a claim safe and accountable:
--
-- 1. **The lease.** A claim is a compare-and-set on `lease_token` and
--    `lease_expires_at`, so two runners cannot hold one row. `attempts` counts
--    the claims, and a row that has spent its third attempt is failed by the
--    reaper rather than claimed again - two retries, then the row stops.
--
-- 2. **The run record.** `agent_task_runs` is one row per attempt: what it
--    spent, how it ended and the digest message it wrote. The per-day and
--    per-member budgets are sums over this table, so a budget is a measurement
--    of what happened rather than a counter that can drift from it.
--
-- 3. **The two stops.** The member's stop is `users.agent_tasks_paused`, read by
--    the claim itself: a paused member's rows are not returned. The operator's
--    stop is the deployment's own flag (the runner checks it before it claims),
--    so a deployment-wide stop costs no claim and no lease.
--
-- The claim is a function, not a query the runner writes, because `for update
-- skip locked` has to run in one statement with the update: a read followed by a
-- write leaves a window in which both runners see the same row.
--
-- Rollback:
--   drop function if exists public.agent_task_budget_used(uuid);
--   drop function if exists public.reap_agent_tasks();
--   drop function if exists public.claim_agent_tasks(integer, integer);
--   drop table if exists public.agent_task_runs;
--   alter table public.agent_tasks
--     drop constraint if exists agent_tasks_attempts,
--     drop column if exists attempts,
--     drop column if exists lease_expires_at,
--     drop column if exists lease_token;
--   revoke update (agent_tasks_paused) on public.users from authenticated;
--   alter table public.users drop column if exists agent_tasks_paused;
-- ============================================================

-- ============================================================
-- The member's stop
-- ============================================================

alter table public.users
  add column if not exists agent_tasks_paused boolean not null default false;

comment on column public.users.agent_tasks_paused is
  'The member''s own stop for every scheduled task they own (ADR-0184 decision 7). The claim reads this, so a paused member''s rows are never leased.';

-- A member owns the switch. The grant is additive to the profile editor's, like
-- the zone in the table's own migration: nothing else on the row becomes
-- writable from a session.
grant update (agent_tasks_paused) on public.users to authenticated;

-- ============================================================
-- The lease
-- ============================================================

alter table public.agent_tasks
  add column if not exists lease_token uuid,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists attempts integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'agent_tasks_attempts') then
    alter table public.agent_tasks
      add constraint agent_tasks_attempts check (attempts between 0 and 3);
  end if;
end;
$$;

comment on column public.agent_tasks.lease_token is
  'The claim that currently owns this row. Every finish, release and failure is conditional on it, so a lease that expired cannot resolve its successor''s run.';
comment on column public.agent_tasks.lease_expires_at is
  'When the claim lapses. A row still running past this point is claimable again until attempts reaches 3, then the reaper fails it.';
comment on column public.agent_tasks.attempts is
  'Claims so far. The first run is attempt 1; two more are the retries ADR-0184 decision 2 allows.';

-- What the reaper reads: rows that are still running. The due index above only
-- covers `active` rows.
create index if not exists idx_agent_tasks_lease
  on public.agent_tasks (lease_expires_at)
  where status = 'running';

-- ============================================================
-- The run record
-- ============================================================

create table if not exists public.agent_task_runs (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references public.agent_tasks (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  state        text not null default 'running',
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  -- The three numbers decision 6 bounds, as the run actually spent them. A
  -- killed run leaves zeroes: an unknown spend is not a guessed one.
  tokens       integer not null default 0,
  tool_calls   integer not null default 0,
  remote_calls integer not null default 0,
  -- The digest this run wrote, when it wrote one. The message is the member's;
  -- the record keeps where it is.
  message_id   uuid references public.chat_messages (id) on delete set null,
  result       text,
  error        text,
  constraint agent_task_runs_state check (state in ('running', 'settled', 'failed')),
  constraint agent_task_runs_counts check (
    tokens >= 0 and tool_calls >= 0 and remote_calls >= 0
  ),
  constraint agent_task_runs_result check (
    result is null or char_length(result) <= 2000
  ),
  constraint agent_task_runs_error check (
    error is null or char_length(error) <= 500
  )
);

comment on table public.agent_task_runs is
  'One row per attempt at a scheduled task (ADR-0184 decisions 2, 5 and 6): what it spent, how it ended and the digest it left.';
comment on column public.agent_task_runs.tokens is
  'The run''s token spend, estimated by the turn''s own four-characters-a-token rule. The per-day and per-member budgets sum this column.';
comment on column public.agent_task_runs.message_id is
  'The assistant message this run wrote. Null when the run never reached a digest.';

alter table public.agent_task_runs enable row level security;

-- What the member's page may read, and what the per-day budget sums.
create index if not exists idx_agent_task_runs_user_day
  on public.agent_task_runs (user_id, started_at desc);

create index if not exists idx_agent_task_runs_task
  on public.agent_task_runs (task_id, started_at desc);

drop policy if exists "Members read their own task runs" on public.agent_task_runs;
create policy "Members read their own task runs"
  on public.agent_task_runs for select
  to authenticated
  using ( user_id = (select auth.uid()) );

revoke all on public.agent_task_runs from anon, authenticated;
-- The member reads what ran; only the service role writes a run, because a run
-- is the scheduler's account and not a surface a session may forge.
grant select on public.agent_task_runs to authenticated;
grant all on public.agent_task_runs to service_role;

-- ============================================================
-- The claim
-- ============================================================

-- One runner, one row: the CTE locks the due rows, and `skip locked` is what a
-- second runner obeys. The update is conditional on the same rows, so the two
-- statements are one decision rather than a read beside a write.
create or replace function public.claim_agent_tasks(
  p_limit integer default 5,
  p_lease_seconds integer default 300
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
       and coalesce(u.agent_tasks_paused, false) = false
       and (
         t.status = 'active'
         or (
           t.status = 'running'
           and (t.lease_expires_at is null or t.lease_expires_at < now())
         )
       )
     order by t.next_run_at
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

revoke all on function public.claim_agent_tasks(integer, integer)
  from public, anon, authenticated;
grant execute on function public.claim_agent_tasks(integer, integer) to service_role;

-- ============================================================
-- The reaper
-- ============================================================

-- A worker that died leaves a `running` row whose lease has lapsed. The claim
-- may pick it up twice more; once the third attempt has also lapsed there is
-- nobody left to fail it, so the next sweep does. Stale run records close here
-- too, because their account should not stay `running` for ever.
create or replace function public.reap_agent_tasks()
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_tasks integer;
begin
  update public.agent_task_runs r
     set state = 'failed',
         finished_at = now(),
         error = coalesce(r.error, 'انتهت المهلة دون إكمال.')
   where r.state = 'running'
     and r.started_at < now() - interval '10 minutes';

  update public.agent_tasks t
     set status = 'failed',
         next_run_at = null,
         lease_token = null,
         lease_expires_at = null,
         last_run_at = coalesce(t.last_run_at, now()),
         last_result = coalesce(t.last_result, 'انتهت المحاولات دون إكمال.')
   where t.status = 'running'
     and t.attempts >= 3
     and t.lease_expires_at is not null
     and t.lease_expires_at < now();

  get diagnostics v_tasks = row_count;
  return v_tasks;
end;
$$;

revoke all on function public.reap_agent_tasks() from public, anon, authenticated;
grant execute on function public.reap_agent_tasks() to service_role;

-- ============================================================
-- What a member's day has spent
-- ============================================================

-- The member's day is the product's Damascus day (ADR-0093), never the zone the
-- task runs in. `p_user_id` null asks for the whole deployment's day, which is
-- why only the service role may execute this.
create or replace function public.agent_task_budget_used(p_user_id uuid default null)
returns table (tokens bigint, tool_calls bigint, remote_calls bigint)
language sql
stable
security definer
set search_path = 'public'
as $$
  select
    coalesce(sum(r.tokens), 0)::bigint,
    coalesce(sum(r.tool_calls), 0)::bigint,
    coalesce(sum(r.remote_calls), 0)::bigint
    from public.agent_task_runs r
   where (p_user_id is null or r.user_id = p_user_id)
     and r.started_at >= (
       ((now() at time zone 'Asia/Damascus')::date)::timestamp
         at time zone 'Asia/Damascus'
     );
$$;

revoke all on function public.agent_task_budget_used(uuid) from public, anon, authenticated;
grant execute on function public.agent_task_budget_used(uuid) to service_role;
