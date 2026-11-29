-- A fair queue, a bounded pool and a 5,000-turn ceiling (#2007).
--
-- Rollback:
--   drop trigger if exists agent_turns_member_concurrency on public.agent_turns;
--   drop function if exists private.enforce_member_turn_concurrency();
--   drop function if exists public.agent_turn_queue_stats();
--   drop function if exists public.claim_queued_agent_turn(uuid[]);
--   create or replace function public.claim_queued_agent_turn() ... (the body in
--     20270121000000_durable_turn.sql); (the old zero-arg signature was
--     dropped here, so restore it as part of the rollback)
--   update public.app_settings set chat_agent_project_daily_turns = 200 where id;
--   alter table public.app_settings
--     alter column chat_agent_project_daily_turns set default 200;
--   update public.usage_limits set pro_cap = 40 where key = 'chat.agent.turn';

-- ------------------------------------------------------------
-- The ceiling is a circuit breaker, not a ration (#2005)
-- ------------------------------------------------------------

alter table public.app_settings
  alter column chat_agent_project_daily_turns set default 5000;

-- An operator who deliberately set another ceiling keeps it. The migration
-- moves the shipped default, not a decision made on the deployment.
update public.app_settings
   set chat_agent_project_daily_turns = 5000
 where id
   and chat_agent_project_daily_turns = 200;

comment on column public.app_settings.chat_agent_project_daily_turns is
  'A circuit breaker against a loop or a bug: 5,000 turns a day across the deployment, warned and alerted at 80%, reviewed monthly against measured cost per turn (#2007).';

-- This program's per-member daily cap: Free 10 (already seeded), Pro 50.
update public.usage_limits
   set pro_cap = 50
 where key = 'chat.agent.turn';

-- ------------------------------------------------------------
-- Fair admission: one turn per member per pass
-- ------------------------------------------------------------

-- Excluding the members already in flight is the whole scheduler: the first
-- pass takes one turn from each member, oldest first, and later passes fill
-- the free pool slots from the members left. Four parallel chats from one
-- member therefore cannot starve a member with one. The caller builds the
-- exclusion list from its own in-flight turns, so every claim stays one
-- database statement with FOR UPDATE SKIP LOCKED and two runners still take
-- two different turns.
-- The old zero-arg signature is replaced, not kept beside the new one: two
-- overloads would leave an ambiguous no-argument call in the cron wake.
drop function if exists public.claim_queued_agent_turn();

create or replace function public.claim_queued_agent_turn(
  p_excluded_members uuid[] default '{}'::uuid[]
)
returns setof public.agent_turns
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_turn   public.agent_turns;
  v_thread uuid;
begin
  select t.* into v_turn
    from public.agent_turns t
   where t.state = 'queued'
     and not (t.member_id = any(coalesce(p_excluded_members, '{}'::uuid[])))
   order by t.created_at, t.id
   for update skip locked
   limit 1;

  if v_turn.id is null then
    return;
  end if;

  v_thread := v_turn.conversation_id;
  perform pg_advisory_xact_lock(hashtext(v_thread::text));

  return query
    update public.agent_turns t
       set state = 'running',
           claimed_at = now(),
           started_at = coalesce(t.started_at, now()),
           resumes = t.resumes + 1
     where t.id = v_turn.id
       and t.state = 'queued'
    returning t.*;
end;
$$;

revoke all on function public.claim_queued_agent_turn(uuid[]) from public, anon, authenticated;
grant execute on function public.claim_queued_agent_turn(uuid[]) to service_role;

comment on function public.claim_queued_agent_turn(uuid[]) is
  'Claims the oldest queued turn whose member is not already in flight. Round-robin admission: one member cannot fill the pool with parallel chats.';

-- ------------------------------------------------------------
-- The one line the operator reads
-- ------------------------------------------------------------

create or replace function public.agent_turn_queue_stats()
returns table (
  queued         integer,
  running        integer,
  oldest_wait_ms bigint,
  oldest_run_ms  bigint
)
language sql
stable
security definer
set search_path = 'public'
as $$
  select
    (select count(*)::integer from public.agent_turns where state = 'queued'),
    (select count(*)::integer from public.agent_turns where state = 'running'),
    (select coalesce(
       floor(extract(epoch from (now() - min(created_at))) * 1000), 0
     )::bigint
       from public.agent_turns where state = 'queued'),
    (select coalesce(
       floor(extract(epoch from (now() - min(coalesce(started_at, claimed_at)))) * 1000), 0
     )::bigint
       from public.agent_turns where state = 'running');
$$;

revoke all on function public.agent_turn_queue_stats() from public, anon, authenticated;
grant execute on function public.agent_turn_queue_stats() to service_role;

comment on function public.agent_turn_queue_stats() is
  'Queue depth, wait time and run time for the runner''s dashboard line and slow-drain diagnosis. Members never read it.';

-- ------------------------------------------------------------
-- The per-member semaphore, checked at enqueue
-- ------------------------------------------------------------

-- A trigger rather than a TS read-then-write: two POSTs from the same member
-- must not both see one open turn and both pass. The count and the insert are
-- one statement here, which is the only place the cap can be enforced.
create or replace function private.enforce_member_turn_concurrency()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_plan text;
  v_cap  integer;
  v_open integer;
begin
  -- A scheduled run's row is created `running` by its own sweep (#1447). It
  -- is not a member chat, so it neither takes nor is blocked by the member's
  -- semaphore.
  if new.state not in ('queued', 'running')
     or coalesce(new.origin, 'member') = 'run' then
    return new;
  end if;

  select plan into v_plan from public.chat_agent_allowance(new.member_id);
  v_cap := case when v_plan = 'pro' then 4 else 2 end;

  select count(*)::integer into v_open
    from public.agent_turns
   where member_id = new.member_id
     and state in ('queued', 'running')
     and coalesce(origin, 'member') = 'member';

  if v_open >= v_cap then
    raise exception using
      errcode = '53402',
      message = 'agent turn concurrency cap reached',
      hint = 'The member already has the plan''s maximum turns in flight.';
  end if;

  return new;
end;
$$;

drop trigger if exists agent_turns_member_concurrency on public.agent_turns;
create trigger agent_turns_member_concurrency
  before insert on public.agent_turns
  for each row execute function private.enforce_member_turn_concurrency();
