-- The three member-writable buckets are capped where the bytes land (#2028).
-- A route can skip its preflight; a direct INSERT into storage.objects cannot
-- skip this trigger. Run with `supabase test db` against the local stack.
--
-- The ceilings are shrunk to bytes so the arithmetic is readable, and objects
-- are seeded under `session_replication_role = replica` to build a baseline
-- without tripping the trigger. Avatars and post images are written by the
-- server — their INSERT policy admits no member — so their assertions insert as
-- `service_role`, the writer the trigger exists to bound. Chat attachments have
-- a member INSERT policy and are asserted as the member. Everything runs in the
-- transaction this file rolls back.

begin;

create extension if not exists pgtap;

select plan(11);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

set local session_replication_role = replica;

-- storage.objects.owner has a foreign key to auth.users, so the members whose
-- bytes the trigger counts need an Auth row as well as a profile row.
insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-00000020a101', 'quota-a@example.invalid'),
  ('00000000-0000-0000-0000-00000020a102', 'quota-b@example.invalid');

-- Two members: the second is needed to cross a project wall with a member who
-- is still under their own ceiling.
insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-00000020a101', 'quota-a@example.invalid', 'quota-a'),
  ('00000000-0000-0000-0000-00000020a102', 'quota-b@example.invalid', 'quota-b');

insert into public.chat_conversations (id, kind, status, created_by)
values (
  '00000000-0000-0000-0000-00000020b101',
  'direct',
  'active',
  '00000000-0000-0000-0000-00000020a101'
);

insert into public.chat_participants (conversation_id, user_id, role, status)
values
  ('00000000-0000-0000-0000-00000020b101', '00000000-0000-0000-0000-00000020a101', 'owner', 'active'),
  ('00000000-0000-0000-0000-00000020b101', '00000000-0000-0000-0000-00000020a102', 'member', 'active');

-- 600 bytes already spent by member A in each bucket. The chat object's first
-- folder is the conversation; its owner is the member who uploaded it.
insert into storage.objects (id, bucket_id, name, owner, metadata)
values
  (
    '00000000-0000-0000-0000-00000020c101',
    'avatars',
    '00000000-0000-0000-0000-00000020a101/00000000-0000-0000-0000-00000020c901.png',
    '00000000-0000-0000-0000-00000020a101',
    '{"size": 600}'::jsonb
  ),
  (
    '00000000-0000-0000-0000-00000020c102',
    'post-images',
    '00000000-0000-0000-0000-00000020a101/00000000-0000-0000-0000-00000020c902.png',
    '00000000-0000-0000-0000-00000020a101',
    '{"size": 600}'::jsonb
  ),
  (
    '00000000-0000-0000-0000-00000020c103',
    'chat-attachments',
    '00000000-0000-0000-0000-00000020b101/00000000-0000-0000-0000-00000020c903/file.pdf',
    '00000000-0000-0000-0000-00000020a101',
    '{"size": 600}'::jsonb
  );

set local session_replication_role = origin;

-- The fixtures above bypassed the write trigger; seed the maintained counters
-- from them the way the cutover migration seeds production.
select public.rebuild_storage_usage_counters();

-- 1000 per member, 1500 for the project: a 500-byte upload crosses the member
-- wall, a 600-byte upload by the other member crosses the project wall, and a
-- 400-byte upload lands exactly on the member ceiling.
reset role;
update public.app_settings
   set avatar_member_bytes = 1000,
       avatar_project_bytes = 1500,
       post_image_member_bytes = 1000,
       post_image_project_bytes = 1500,
       chat_attachment_member_bytes = 1000,
       chat_attachment_daily_bytes = 800,
       chat_attachment_project_bytes = 1500
 where id;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000020a101')::text,
  true
);

set local role service_role;

-- ---------------------------------------------------------------------------
-- avatars
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values (
      '00000000-0000-0000-0000-00000020d101',
      'avatars',
      '00000000-0000-0000-0000-00000020a101/00000000-0000-0000-0000-00000020d901.png',
      '00000000-0000-0000-0000-00000020a101',
      '{"size": 500}'::jsonb
    )
  $$,
  '53400',
  'avatar member storage is full',
  'an avatar upload past the member ceiling is refused at the bucket'
);

with stored as (
  insert into storage.objects (id, bucket_id, name, owner, metadata)
  values (
    '00000000-0000-0000-0000-00000020d102',
    'avatars',
    '00000000-0000-0000-0000-00000020a101/00000000-0000-0000-0000-00000020d902.png',
    '00000000-0000-0000-0000-00000020a101',
    '{"size": 400}'::jsonb
  )
  returning 1
)
select is(count(*)::integer, 1, 'an avatar upload landing exactly on the member ceiling is stored') from stored;

-- The avatar policy scopes a write to the caller's own folder, so the second
-- member's ceiling test has to carry their claims, not just their folder name.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000020a102')::text,
  true
);

select throws_ok(
  $$
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values (
      '00000000-0000-0000-0000-00000020d103',
      'avatars',
      '00000000-0000-0000-0000-00000020a102/00000000-0000-0000-0000-00000020d903.png',
      '00000000-0000-0000-0000-00000020a102',
      '{"size": 600}'::jsonb
    )
  $$,
  '53400',
  'avatar project storage is full',
  'an avatar upload past the project ceiling is refused even for a member under theirs'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000020a101')::text,
  true
);

-- ---------------------------------------------------------------------------
-- chat-attachments: an object never attached to a message still spends bytes
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values (
      '00000000-0000-0000-0000-00000020d201',
      'chat-attachments',
      '00000000-0000-0000-0000-00000020b101/00000000-0000-0000-0000-00000020d904/file.pdf',
      '00000000-0000-0000-0000-00000020a101',
      '{"size": 500}'::jsonb
    )
  $$,
  '53400',
  'chat attachment member storage is full',
  'a chat upload with no message row is still refused past the member ceiling'
);

with stored as (
  insert into storage.objects (id, bucket_id, name, owner, metadata)
  values (
    '00000000-0000-0000-0000-00000020d202',
    'chat-attachments',
    '00000000-0000-0000-0000-00000020b101/00000000-0000-0000-0000-00000020d905/file.pdf',
    '00000000-0000-0000-0000-00000020a101',
    '{"size": 400}'::jsonb
  )
  returning 1
)
select is(count(*)::integer, 1, 'a chat upload landing exactly on the member ceiling is stored') from stored;

select throws_ok(
  $$
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values (
      '00000000-0000-0000-0000-00000020d203',
      'chat-attachments',
      '00000000-0000-0000-0000-00000020b101/00000000-0000-0000-0000-00000020d906/file.pdf',
      '00000000-0000-0000-0000-00000020a102',
      '{"size": 600}'::jsonb
    )
  $$,
  '53400',
  'chat attachment project storage is full',
  'a chat upload past the project ceiling is refused for the other member too'
);

-- ---------------------------------------------------------------------------
-- post-images keep the sentence and the behaviour they had
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values (
      '00000000-0000-0000-0000-00000020d301',
      'post-images',
      '00000000-0000-0000-0000-00000020a101/00000000-0000-0000-0000-00000020d907.png',
      '00000000-0000-0000-0000-00000020a101',
      '{"size": 500}'::jsonb
    )
  $$,
  '53400',
  'post image member storage is full',
  'the original bucket still refuses past its member ceiling'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000020a102')::text,
  true
);

select throws_ok(
  $$
    insert into storage.objects (id, bucket_id, name, owner, metadata)
    values (
      '00000000-0000-0000-0000-00000020d302',
      'post-images',
      '00000000-0000-0000-0000-00000020a102/00000000-0000-0000-0000-00000020d908.png',
      '00000000-0000-0000-0000-00000020a102',
      '{"size": 1000}'::jsonb
    )
  $$,
  '53400',
  'post image project storage is full',
  'the original bucket still refuses past its project ceiling'
);

-- ---------------------------------------------------------------------------
-- A new bucket cannot ship uncapped
-- ---------------------------------------------------------------------------

reset role;

select is_empty(
  $$
    select b.id
      from storage.buckets b
     where exists (
             select 1
               from pg_policies p
              where p.schemaname = 'storage'
                and p.tablename = 'objects'
                and p.cmd = 'INSERT'
                and p.roles::text like '%authenticated%'
                and position('bucket_id = ''' || b.id || '''' in p.with_check) > 0
           )
       and not exists (
             select 1
               from private.storage_bucket_quotas q
              where q.bucket_id = b.id
           )
  $$,
  'every bucket that admits authenticated INSERT has a ceiling row'
);

select is(
  (select member_bytes from private.storage_bucket_quotas where bucket_id = 'avatars'),
  1000::bigint,
  'the registry reads the current setting, not a copied number'
);

select is(
  (
    select count(*)::integer
      from pg_trigger
     where tgrelid = 'storage.objects'::regclass
       and tgname = 'enforce_post_image_quota'
       and not tgisinternal
  ),
  1,
  'one general trigger, not one per bucket, watches storage.objects'
);

select * from finish();

rollback;
