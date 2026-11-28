-- Assertions for the scheduled-task row and the member's zone (#1443).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- ADR-0184 decisions 1 and 10: a task is a row the member owns, its ceiling
-- cannot rise above 1, its timezone is a snapshot taken at creation (never a
-- later read of the profile), and deleting the account takes the tasks with it.
-- The two clocks are pinned separately in
-- `shared/contracts/__tests__/agent-tasks.test.ts`; this file is the database's
-- half: the owner boundary, the constraints and the cascade.
--
-- The fixtures seed with `session_replication_role = replica`, so the profile
-- triggers do not fight the rows; the whole file rolls back.

begin;

create extension if not exists pgtap;

select plan(14);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

select set_config('test.a', '00000000-0000-0000-0000-0000000e1101', true);
select set_config('test.b', '00000000-0000-0000-0000-0000000e1102', true);

set local session_replication_role = replica;

insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-0000000e1101', 'tasks-a@example.invalid'),
  ('00000000-0000-0000-0000-0000000e1102', 'tasks-b@example.invalid');

insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-0000000e1101', 'tasks-a@example.invalid', 'tasks-a'),
  ('00000000-0000-0000-0000-0000000e1102', 'tasks-b@example.invalid', 'tasks-b');

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- The table is protected, and the profile carries the zone
-- ---------------------------------------------------------------------------

select is(
  (select relrowsecurity from pg_class where oid = 'public.agent_tasks'::regclass),
  true,
  'row level security is on for public.agent_tasks'
);

select is(
  (select timezone from public.users where id = current_setting('test.a')::uuid),
  'Asia/Damascus',
  'a profile row gets the Damascus zone until the member chooses another'
);

-- ---------------------------------------------------------------------------
-- The owner's boundary
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('test.a'))::text,
  true
);
set local role authenticated;

select lives_ok(
  $$ insert into public.agent_tasks
       (user_id, kind, prompt, schedule, timezone, next_run_at, budget)
     values (
       '00000000-0000-0000-0000-0000000e1101',
       'reminder',
       'ذكّرني أن أتصل بأمي',
       '0 6 * * *',
       'Asia/Tokyo',
       '2026-11-28T03:00:00Z',
       '{"tokens": 6000, "toolCalls": 4, "remoteCalls": 2}'::jsonb
     ) $$,
  'the member creates a task in their own zone'
);

select is(
  (select count(*)::integer from public.agent_tasks),
  1,
  'the owner reads the task they created'
);

reset role;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('test.b'))::text,
  true
);
set local role authenticated;

select is(
  (select count(*)::integer from public.agent_tasks),
  0,
  'another member reads none of it'
);

select throws_ok(
  $$ insert into public.agent_tasks
       (user_id, kind, prompt, schedule, timezone, next_run_at, budget)
     values (
       '00000000-0000-0000-0000-0000000e1101',
       'reminder',
       'اكتب على حساب غيري',
       '0 6 * * *',
       'Asia/Tokyo',
       '2026-11-28T03:00:00Z',
       '{"tokens": 1, "toolCalls": 1, "remoteCalls": 1}'::jsonb
     ) $$,
  '42501',
  null,
  'a member cannot create a task for somebody else'
);

select results_eq(
  $$ with changed as (
       update public.agent_tasks set prompt = 'غيّرتها'
       returning 1
     )
     select count(*)::integer from changed $$,
  $$ values (0) $$,
  'a member cannot change a task they do not own'
);

-- ---------------------------------------------------------------------------
-- The ceiling is a control, and a task names its zone and its time
-- ---------------------------------------------------------------------------

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('test.a'))::text,
  true
);
set local role authenticated;

select throws_ok(
  $$ insert into public.agent_tasks
       (user_id, kind, prompt, schedule, timezone, next_run_at, budget, tier_ceiling)
     values (
       '00000000-0000-0000-0000-0000000e1101',
       'task',
       'انشري هذا المنشور',
       '0 6 * * *',
       'Asia/Tokyo',
       '2026-11-28T03:00:00Z',
       '{"tokens": 6000, "toolCalls": 4, "remoteCalls": 2}'::jsonb,
       2
     ) $$,
  '23514',
  null,
  'a task cannot carry a ceiling above tier 1'
);

select throws_ok(
  $$ insert into public.agent_tasks
       (user_id, kind, prompt, schedule, next_run_at, budget)
     values (
       '00000000-0000-0000-0000-0000000e1101',
       'reminder',
       'بلا منطقة زمنية',
       '0 6 * * *',
       '2026-11-28T03:00:00Z',
       '{"tokens": 6000, "toolCalls": 4, "remoteCalls": 2}'::jsonb
     ) $$,
  '23502',
  null,
  'a task cannot be created without the zone it means'
);

select throws_ok(
  $$ insert into public.agent_tasks
       (user_id, kind, prompt, schedule, timezone, budget)
     values (
       '00000000-0000-0000-0000-0000000e1101',
       'reminder',
       'بلا وقت',
       '0 6 * * *',
       'Asia/Tokyo',
       '{"tokens": 6000, "toolCalls": 4, "remoteCalls": 2}'::jsonb
     ) $$,
  '23514',
  null,
  'an active task names its next run'
);

-- ---------------------------------------------------------------------------
-- The zone is the member's, and the task keeps its snapshot
-- ---------------------------------------------------------------------------

select lives_ok(
  $$ update public.users set timezone = 'Europe/Berlin'
      where id = '00000000-0000-0000-0000-0000000e1101' $$,
  'the member changes their own zone'
);

select is(
  (select timezone from public.agent_tasks limit 1),
  'Asia/Tokyo',
  'a later profile change does not move the task that snapshotted its zone'
);

select throws_ok(
  $$ update public.users set is_admin = true
      where id = '00000000-0000-0000-0000-0000000e1101' $$,
  '42501',
  null,
  'the new column grant does not widen the profile row'
);

-- ---------------------------------------------------------------------------
-- Deleting the account removes its tasks
-- ---------------------------------------------------------------------------

reset role;

delete from auth.users where id = current_setting('test.a')::uuid;

select is(
  (select count(*)::integer from public.agent_tasks),
  0,
  'deleting the account takes its tasks with it'
);

select * from finish();

rollback;
