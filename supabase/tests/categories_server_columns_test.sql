-- Assertions for `public.categories.is_default` being server-owned (#2522).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The flag decides whether a row is served to somebody who does not own it:
-- the guest SpendTrack seed reads `is_default = true` on the admin client, and
-- every member's category list unions default rows with their own. The member
-- still creates and edits categories, but the column-level grant keeps the
-- flag out of their INSERT/UPDATE.
--
-- Every write happens inside the transaction this file rolls back.

begin;

create extension if not exists pgtap;

select plan(17);

-- The grant layer is the boundary: authenticated keeps SELECT/DELETE and the
-- other columns, but no table-wide INSERT/UPDATE and no is_default write.

select ok(
  not has_table_privilege('authenticated', 'public.categories', 'insert'),
  'authenticated has no table-wide INSERT on categories'
);

select ok(
  not has_table_privilege('authenticated', 'public.categories', 'update'),
  'authenticated has no table-wide UPDATE on categories'
);

select ok(
  has_table_privilege('authenticated', 'public.categories', 'select'),
  'authenticated keeps SELECT on categories'
);

select ok(
  has_table_privilege('authenticated', 'public.categories', 'delete'),
  'authenticated keeps DELETE on categories'
);

select ok(
  not has_column_privilege('authenticated', 'public.categories', 'is_default', 'insert'),
  'authenticated cannot insert is_default'
);

select ok(
  not has_column_privilege('authenticated', 'public.categories', 'is_default', 'update'),
  'authenticated cannot update is_default'
);

select ok(
  has_column_privilege('authenticated', 'public.categories', 'name', 'insert'),
  'authenticated can still insert the editor-owned columns'
);

select ok(
  has_column_privilege('authenticated', 'public.categories', 'name', 'update'),
  'authenticated can still update the editor-owned columns'
);

select ok(
  has_table_privilege('anon', 'public.categories', 'select'),
  'anon keeps SELECT on categories'
);

select ok(
  not has_column_privilege('anon', 'public.categories', 'is_default', 'insert'),
  'anon cannot insert is_default'
);

select ok(
  not has_column_privilege('anon', 'public.categories', 'is_default', 'update'),
  'anon cannot update is_default'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

set local session_replication_role = replica;

insert into auth.users (id, email)
values ('00000000-0000-0000-0000-00000000c201', 'cat-server@example.invalid');

set local session_replication_role = origin;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000c201')::text,
  true
);

set local role authenticated;

-- The row would satisfy the owner policy, so the refusal is the column grant,
-- not a row the policy would have rejected.
select throws_ok(
  $$
    insert into public.categories (id, user_id, name, color_hex, is_default)
    values (
      '00000000-0000-0000-0000-00000000c301',
      '00000000-0000-0000-0000-00000000c201',
      'Published from a member',
      '#112233',
      true
    )
  $$,
  '42501',
  null,
  'a member cannot insert a category with is_default = true'
);

select lives_ok(
  $$
    insert into public.categories (id, user_id, name, color_hex)
    values (
      '00000000-0000-0000-0000-00000000c302',
      '00000000-0000-0000-0000-00000000c201',
      'Personal',
      '#445566'
    )
  $$,
  'a member can still create an ordinary category'
);

select throws_ok(
  $$
    update public.categories
       set is_default = true
     where id = '00000000-0000-0000-0000-00000000c302'
  $$,
  '42501',
  null,
  'a member cannot publish an owned category as default'
);

select lives_ok(
  $$
    update public.categories
       set name = 'Renamed'
     where id = '00000000-0000-0000-0000-00000000c302'
  $$,
  'a member can still edit their own category'
);

-- The server still ships the defaults; only the Data API roles lost the flag.
reset role;

set local role service_role;

select lives_ok(
  $$
    insert into public.categories (id, user_id, name, color_hex, is_default)
    values (
      '00000000-0000-0000-0000-00000000c303',
      null,
      'Default',
      '#AEB6BF',
      true
    )
  $$,
  'service_role can still seed a default category'
);

select is(
  (
    select count(*)::integer
      from public.categories
     where is_default
       and user_id is null
  ),
  1,
  'the seeded default is published to the ownerless read'
);

reset role;

select * from finish();

rollback;
