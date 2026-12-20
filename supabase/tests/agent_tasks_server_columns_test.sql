-- Assertions for the scheduler-owned columns of public.agent_tasks (#2633).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The member owns their task's input and schedule, but budget, ceiling, status,
-- attempts, lease and result are the scheduler's state. The grant layer keeps
-- authenticated away from those columns, the SECURITY DEFINER creation RPC
-- writes the server's own values, and the runner clamps the meter to the day
-- ceilings. Every write happens inside the transaction this file rolls back.

begin;

create extension if not exists pgtap;

select plan(26);

-- ---------------------------------------------------------------------------
-- The grant layer
-- ---------------------------------------------------------------------------

select ok(
  not has_table_privilege('authenticated', 'public.agent_tasks', 'insert'),
  'authenticated has no table-wide INSERT on agent_tasks'
);

select ok(
  not has_table_privilege('authenticated', 'public.agent_tasks', 'update'),
  'authenticated has no table-wide UPDATE on agent_tasks'
);

select ok(
  has_table_privilege('authenticated', 'public.agent_tasks', 'select'),
  'authenticated keeps SELECT on agent_tasks'
);

select ok(
  has_table_privilege('authenticated', 'public.agent_tasks', 'delete'),
  'authenticated keeps DELETE on agent_tasks'
);

select is(
  (
    select count(*)::integer
      from unnest(array[
        'budget',
        'tier_ceiling',
        'status',
        'attempts',
        'lease_token',
        'lease_expires_at',
        'last_run_at',
        'last_result',
        'created_by'
      ]) as column_name
     where has_column_privilege('authenticated', 'public.agent_tasks', column_name, 'insert')
  ),
  0,
  'authenticated cannot insert any scheduler-owned column'
);

select is(
  (
    select count(*)::integer
      from unnest(array[
        'budget',
        'tier_ceiling',
        'status',
        'attempts',
        'lease_token',
        'lease_expires_at',
        'last_run_at',
        'last_result',
        'created_by'
      ]) as column_name
     where has_column_privilege('authenticated', 'public.agent_tasks', column_name, 'update')
  ),
  0,
  'authenticated cannot update any scheduler-owned column'
);

select is(
  (
    select count(*)::integer
      from unnest(array['prompt', 'schedule', 'timezone', 'next_run_at']) as column_name
     where has_column_privilege('authenticated', 'public.agent_tasks', column_name, 'update')
  ),
  4,
  'authenticated keeps the member-editable columns'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.create_agent_task(text, text, text, text, timestamptz)',
    'execute'
  ),
  'authenticated may call the creation RPC'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.create_agent_task(text, text, text, text, timestamptz)',
    'execute'
  ),
  'anon may not call the creation RPC'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

set local session_replication_role = replica;

insert into auth.users (id, email)
values ('00000000-0000-0000-0000-00000000c233', 'tasks-server-owned@example.invalid');

set local session_replication_role = origin;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000c233')::text,
  true
);

set local role authenticated;

-- ---------------------------------------------------------------------------
-- The creation RPC writes the server's values
-- ---------------------------------------------------------------------------

select lives_ok(
  $$ select public.create_agent_task(
       'reminder',
       'اشرب الماء.',
       '0 6 * * *',
       'Asia/Damascus',
       '2026-12-21T03:00:00Z'::timestamptz
     ) $$,
  'a member creates a reminder through the RPC'
);

select is(
  (select user_id from public.agent_tasks where kind = 'reminder'),
  '00000000-0000-0000-0000-00000000c233'::uuid,
  'the RPC derives the owner from auth.uid()'
);

select is(
  (select budget from public.agent_tasks where kind = 'reminder'),
  '{"tokens": 0, "toolCalls": 0, "remoteCalls": 0}'::jsonb,
  'a reminder gets the server zero budget'
);

select is(
  (select status from public.agent_tasks where kind = 'reminder'),
  'active',
  'the RPC sets an active status'
);

select is(
  (select attempts from public.agent_tasks where kind = 'reminder'),
  0,
  'the RPC starts the attempt count at zero'
);

select ok(
  (select lease_token from public.agent_tasks where kind = 'reminder') is null,
  'the RPC starts without a lease'
);

select is(
  (select tier_ceiling::integer from public.agent_tasks where kind = 'reminder'),
  1,
  'the RPC pins the tier ceiling to one'
);

select is(
  (select created_by from public.agent_tasks where kind = 'reminder'),
  'member',
  'the RPC sets created_by itself'
);

select lives_ok(
  $$ select public.create_agent_task(
       'task',
       'اكتب ملخصاً.',
       '0 6 * * *',
       'Asia/Damascus',
       '2026-12-21T03:00:00Z'::timestamptz
     ) $$,
  'a member creates a non-reminder task through the RPC'
);

select is(
  (select budget from public.agent_tasks where kind = 'task'),
  '{"tokens": 60000, "toolCalls": 30, "remoteCalls": 10}'::jsonb,
  'a non-reminder task gets the server per-run budget, not a member-supplied one'
);

-- ---------------------------------------------------------------------------
-- A member cannot write the scheduler's columns directly
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ insert into public.agent_tasks
       (user_id, kind, prompt, schedule, timezone, next_run_at, budget)
     values (
       '00000000-0000-0000-0000-00000000c233',
       'reminder',
       'تذكير بميزانية مزيفة',
       '0 6 * * *',
       'Asia/Damascus',
       '2026-12-21T03:00:00Z',
       '{"tokens": 10000000, "toolCalls": 1000, "remoteCalls": 1000}'::jsonb
     ) $$,
  '42501',
  null,
  'a member cannot insert an oversized budget through the Data API'
);

select throws_ok(
  $$ update public.agent_tasks set attempts = 0 where kind = 'task' $$,
  '42501',
  null,
  'a member cannot reset the attempt count'
);

select throws_ok(
  $$ update public.agent_tasks
        set status = 'running',
            lease_token = gen_random_uuid(),
            lease_expires_at = now() + interval '5 minutes'
      where kind = 'task' $$,
  '42501',
  null,
  'a member cannot move status or the lease fields'
);

select throws_ok(
  $$ update public.agent_tasks set budget = '{"tokens": 9999999}'::jsonb where kind = 'task' $$,
  '42501',
  null,
  'a member cannot rewrite the stored budget'
);

select lives_ok(
  $$ update public.agent_tasks
        set prompt = 'غيّرت النص.',
            schedule = '0 7 * * *',
            timezone = 'Europe/Berlin',
            next_run_at = '2026-12-22T04:00:00Z'
      where kind = 'task' $$,
  'a member still edits the prompt, schedule, zone and next run of their own task'
);

select is(
  (select prompt from public.agent_tasks where kind = 'task'),
  'غيّرت النص.',
  'the member-editable prompt update landed'
);

select lives_ok(
  $$ delete from public.agent_tasks where kind = 'task' $$,
  'a member still deletes their own task'
);

select * from finish();

rollback;
