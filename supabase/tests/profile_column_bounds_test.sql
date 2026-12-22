-- Assertions for the database bounds on member-writable profile columns (#2733).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- `public.users` is reachable through the publishable-key Data API with a
-- member's own session, so the column grants and table checks are the value
-- boundary for `username`, `name`, `bio` and `last_seen_at`. Every write below
-- runs as the role the request would use, and the whole file rolls back.

begin;

create extension if not exists pgtap;

select plan(32);

-- ---------------------------------------------------------------------------
-- The grant layer
-- ---------------------------------------------------------------------------

select ok(
  not has_column_privilege('authenticated', 'public.users', 'username', 'update'),
  'authenticated cannot update users.username directly'
);

select ok(
  not has_column_privilege('authenticated', 'public.users', 'last_seen_at', 'update'),
  'authenticated cannot update users.last_seen_at directly'
);

select ok(
  has_column_privilege('authenticated', 'public.users', 'name', 'update'),
  'authenticated still updates the profile name'
);

select ok(
  has_column_privilege('authenticated', 'public.users', 'bio', 'update'),
  'authenticated still updates the profile bio'
);

select ok(
  has_column_privilege('authenticated', 'public.users', 'gender', 'update'),
  'authenticated still updates the profile gender'
);

select ok(
  has_column_privilege('authenticated', 'public.users', 'timezone', 'update'),
  'authenticated still updates the profile timezone'
);

select ok(
  has_column_privilege('authenticated', 'public.users', 'agent_tasks_paused', 'update'),
  'authenticated still updates the task pause toggle'
);

select ok(
  has_table_privilege('authenticated', 'public.users', 'select'),
  'authenticated keeps SELECT on users'
);

select ok(
  has_table_privilege('service_role', 'public.users', 'update'),
  'service_role keeps the server write path'
);

select ok(
  has_function_privilege('authenticated', 'public.touch_last_seen()', 'execute'),
  'authenticated can call the heartbeat RPC'
);

select ok(
  not has_function_privilege('anon', 'public.touch_last_seen()', 'execute'),
  'anon cannot call the heartbeat RPC'
);

-- ---------------------------------------------------------------------------
-- The constraints and the RPC definition
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from pg_constraint
     where conrelid = 'public.users'::regclass
       and conname = 'users_username_shape'
  ),
  'users_username_shape exists'
);

select ok(
  exists (
    select 1 from pg_constraint
     where conrelid = 'public.users'::regclass
       and conname = 'users_name_length'
  ),
  'users_name_length exists'
);

select ok(
  exists (
    select 1 from pg_constraint
     where conrelid = 'public.users'::regclass
       and conname = 'users_bio_length'
  ),
  'users_bio_length exists'
);

select ok(
  (
    select prosecdef
    from pg_proc
    where oid = 'public.touch_last_seen()'::regprocedure
  ),
  'touch_last_seen is SECURITY DEFINER'
);

select ok(
  (
    select proconfig
    from pg_proc
    where oid = 'public.touch_last_seen()'::regprocedure
  ) @> array['search_path=public'],
  'touch_last_seen pins search_path'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

set local session_replication_role = replica;

insert into auth.users (id, email)
values ('00000000-0000-0000-0000-00000000c101', 'bounds-owner@example.invalid');

insert into public.users (id, email, username, name, bio, last_seen_at)
values (
  '00000000-0000-0000-0000-00000000c101',
  'bounds-owner@example.invalid',
  'bounds-owner',
  'ريم',
  null,
  '2000-01-01T00:00:00Z'
);

set local session_replication_role = origin;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000c101')::text,
  true
);

-- ---------------------------------------------------------------------------
-- The member's direct Data API writes
-- ---------------------------------------------------------------------------

set local role authenticated;

select throws_ok(
  $$
    update public.users
       set username = 'new-handle'
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '42501',
  null,
  'a member cannot rewrite users.username directly'
);

select throws_ok(
  $$
    update public.users
       set last_seen_at = '2099-01-01T00:00:00Z'
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '42501',
  null,
  'a member cannot forge users.last_seen_at directly'
);

select lives_ok(
  $$
    update public.users
       set name = 'ريم عبد الله'
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  'a member still edits a valid display name'
);

select throws_ok(
  $$
    update public.users
       set name = repeat('a', 81)
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '23514',
  null,
  'a display name over 80 characters is refused'
);

select throws_ok(
  $$
    update public.users
       set name = ' ريم '
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '23514',
  null,
  'an untrimmed or blank display name is refused'
);

select lives_ok(
  $$
    update public.users
       set bio = repeat('b', 500)
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  'a member still edits a 500-character bio'
);

select throws_ok(
  $$
    update public.users
       set bio = repeat('b', 501)
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '23514',
  null,
  'a bio over 500 characters is refused'
);

select lives_ok(
  $$ select public.touch_last_seen() $$,
  'a member can stamp their own last seen through the RPC'
);

select ok(
  (
    select last_seen_at > now() - interval '5 minutes'
    from public.users
    where id = '00000000-0000-0000-0000-00000000c101'
  ),
  'the heartbeat RPC stamps now(), not a member-supplied value'
);

reset role;

select set_config('request.jwt.claims', '{}', true);

set local role authenticated;

select throws_ok(
  $$ select public.touch_last_seen() $$,
  '42501',
  null,
  'the heartbeat RPC refuses a session with no auth.uid()'
);

-- ---------------------------------------------------------------------------
-- Anon and the server role
-- ---------------------------------------------------------------------------

reset role;

set local role anon;

select throws_ok(
  $$ select public.touch_last_seen() $$,
  '42501',
  null,
  'anon cannot call the heartbeat RPC'
);

reset role;

set local role service_role;

select lives_ok(
  $$
    update public.users
       set username = 'bounds-owner-2'
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  'service_role still writes a valid handle for the member'
);

select throws_ok(
  $$
    update public.users
       set username = 'Bad Handle!'
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '23514',
  null,
  'a handle with invalid characters is refused by the check'
);

select throws_ok(
  $$
    update public.users
       set username = 'ab'
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '23514',
  null,
  'a handle shorter than 3 characters is refused by the check'
);

select throws_ok(
  $$
    update public.users
       set username = repeat('a', 31)
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  '23514',
  null,
  'a handle longer than 30 characters is refused by the check'
);

select lives_ok(
  $$
    update public.users
       set username = 'رؤية'
     where id = '00000000-0000-0000-0000-00000000c101'
  $$,
  'an Arabic handle within the contract shape is accepted'
);

reset role;

select * from finish();

rollback;
