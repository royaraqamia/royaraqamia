-- Assertions for server-owned avatar storage references (#2683).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- `users.avatar_url` and `assistant_identities.avatar_url` name objects in the
-- shared `avatars` bucket, which the server deletes on replacement or removal
-- with the service role. The authenticated Data API role must not choose either
-- value; the member keeps their other profile and assistant columns, and the
-- service role keeps the server's write path. Every write rolls back.

begin;

create extension if not exists pgtap;

select plan(23);

-- ---------------------------------------------------------------------------
-- The grant layer
-- ---------------------------------------------------------------------------

select ok(
  not has_column_privilege('authenticated', 'public.users', 'avatar_url', 'update'),
  'authenticated cannot update users.avatar_url'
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
  has_table_privilege('authenticated', 'public.users', 'select'),
  'authenticated keeps SELECT on users'
);

select ok(
  not has_table_privilege('authenticated', 'public.assistant_identities', 'insert'),
  'authenticated has no table-wide INSERT on assistant_identities'
);

select ok(
  not has_table_privilege('authenticated', 'public.assistant_identities', 'update'),
  'authenticated has no table-wide UPDATE on assistant_identities'
);

select ok(
  has_table_privilege('authenticated', 'public.assistant_identities', 'select'),
  'authenticated keeps SELECT on assistant_identities'
);

select ok(
  has_table_privilege('authenticated', 'public.assistant_identities', 'delete'),
  'authenticated keeps DELETE on assistant_identities'
);

select ok(
  not has_column_privilege('authenticated', 'public.assistant_identities', 'avatar_url', 'insert'),
  'authenticated cannot insert assistant_identities.avatar_url'
);

select ok(
  not has_column_privilege('authenticated', 'public.assistant_identities', 'avatar_url', 'update'),
  'authenticated cannot update assistant_identities.avatar_url'
);

select ok(
  has_column_privilege('authenticated', 'public.assistant_identities', 'name', 'insert'),
  'authenticated can still insert the assistant name'
);

select ok(
  has_column_privilege('authenticated', 'public.assistant_identities', 'name', 'update'),
  'authenticated can still update the assistant name'
);

select ok(
  has_column_privilege('authenticated', 'public.assistant_identities', 'voice', 'update'),
  'authenticated can still update the assistant voice'
);

select ok(
  has_column_privilege('service_role', 'public.users', 'avatar_url', 'update'),
  'service_role keeps the users.avatar_url write path'
);

select ok(
  has_table_privilege('service_role', 'public.assistant_identities', 'update'),
  'service_role keeps the assistant_identities write path'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

set local session_replication_role = replica;

insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-00000000a101', 'avatar-owner@example.invalid'),
  ('00000000-0000-0000-0000-00000000a102', 'avatar-other@example.invalid');

insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-00000000a101', 'avatar-owner@example.invalid', 'avatar_owner'),
  ('00000000-0000-0000-0000-00000000a102', 'avatar-other@example.invalid', 'avatar_other');

set local session_replication_role = origin;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000a101')::text,
  true
);

-- ---------------------------------------------------------------------------
-- The member can still edit their row, but not the storage reference
-- ---------------------------------------------------------------------------

set local role authenticated;

select throws_ok(
  $$
    update public.users
       set avatar_url =
         'https://proj.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000a102/face.png'
     where id = '00000000-0000-0000-0000-00000000a101'
  $$,
  '42501',
  null,
  'a member cannot rewrite their own users.avatar_url through the Data API'
);

select lives_ok(
  $$
    update public.users
       set name = 'ريم'
     where id = '00000000-0000-0000-0000-00000000a101'
  $$,
  'a member still edits their own display name'
);

select throws_ok(
  $$
    insert into public.assistant_identities (user_id, assistant_key, avatar_url)
    values (
      '00000000-0000-0000-0000-00000000a101',
      'default',
      'https://proj.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000a101/face.png'
    )
  $$,
  '42501',
  null,
  'a member cannot insert an assistant face URL directly'
);

select lives_ok(
  $$
    insert into public.assistant_identities (user_id, assistant_key, name)
    values ('00000000-0000-0000-0000-00000000a101', 'default', 'حكيم')
  $$,
  'a member can still create their assistant row without a face'
);

select throws_ok(
  $$
    update public.assistant_identities
       set avatar_url =
         'https://proj.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000a102/face.png'
     where user_id = '00000000-0000-0000-0000-00000000a101'
       and assistant_key = 'default'
  $$,
  '42501',
  null,
  'a member cannot rewrite their assistant face URL through the Data API'
);

select lives_ok(
  $$
    update public.assistant_identities
       set name = 'نور', voice = 'feminine'
     where user_id = '00000000-0000-0000-0000-00000000a101'
       and assistant_key = 'default'
  $$,
  'a member still edits their assistant name and voice'
);

-- ---------------------------------------------------------------------------
-- The server keeps its write path
-- ---------------------------------------------------------------------------

reset role;

set local role service_role;

select lives_ok(
  $$
    update public.users
       set avatar_url =
         'https://proj.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000a101/own.png'
     where id = '00000000-0000-0000-0000-00000000a101'
  $$,
  'service_role still stores a member avatar URL'
);

select lives_ok(
  $$
    insert into public.assistant_identities (user_id, assistant_key, avatar_url)
    values (
      '00000000-0000-0000-0000-00000000a101',
      'dentist',
      'https://proj.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000a101/dentist.png'
    )
  $$,
  'service_role still stores a specialist face URL'
);

reset role;

select * from finish();

rollback;
