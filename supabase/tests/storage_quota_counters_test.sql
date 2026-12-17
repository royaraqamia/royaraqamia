-- Assertions for the maintained storage and attachment quota counters (#2618).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The counters are the quota contract: a two-step Storage write counts once, a
-- metadata replay counts nothing, a refusal rolls the increment back, a delete
-- returns the bytes, chat attachment inserts/deletes move the member/project
-- rows, the reconciliation reports drift and the nightly sweep prunes old
-- daily rows and returns the mismatch count. Everything runs in the
-- transaction this file rolls back.

begin;

create extension if not exists pgtap;

select plan(21);

select set_config('storage.allow_delete_query', 'true', true);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000260101')::text,
  true
);

set local session_replication_role = replica;

insert into public.users (id, email, username)
values (
  '00000000-0000-0000-0000-000000260101',
  'quota-counter@example.invalid',
  'quota-counter'
);
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);

insert into public.chat_conversations (id, kind, status, created_by)
values (
  '00000000-0000-0000-0000-000000260201',
  'direct',
  'active',
  '00000000-0000-0000-0000-000000260101'
);

insert into public.chat_participants (conversation_id, user_id, role, status)
values (
  '00000000-0000-0000-0000-000000260201',
  '00000000-0000-0000-0000-000000260101',
  'owner',
  'active'
);

insert into public.chat_messages (id, conversation_id, sender_id, body, created_at)
values (
  '00000000-0000-0000-0000-000000260301',
  '00000000-0000-0000-0000-000000260201',
  '00000000-0000-0000-0000-000000260101',
  'مع مرفق',
  now()
);

insert into storage.objects (id, bucket_id, name, owner, metadata)
values
  (
    '00000000-0000-0000-0000-000000260401',
    'post-images',
    '00000000-0000-0000-0000-000000260101/old.png',
    '00000000-0000-0000-0000-000000260101',
    '{"size": 200}'::jsonb
  ),
  (
    '00000000-0000-0000-0000-000000260402',
    'chat-attachments',
    '00000000-0000-0000-0000-000000260201/00000000-0000-0000-0000-000000260501/old.pdf',
    '00000000-0000-0000-0000-000000260101',
    '{"size": 500}'::jsonb
  );

insert into public.chat_attachments
  (message_id, uploader_id, storage_path, file_name, mime_type, byte_size, created_at)
values
  (
    '00000000-0000-0000-0000-000000260301',
    '00000000-0000-0000-0000-000000260101',
    '00000000-0000-0000-0000-000000260201/00000000-0000-0000-0000-000000260501/old.pdf',
    'old.pdf',
    'application/pdf',
    500,
    now()
  ),
  (
    '00000000-0000-0000-0000-000000260301',
    '00000000-0000-0000-0000-000000260101',
    '00000000-0000-0000-0000-000000260201/00000000-0000-0000-0000-000000260502/old.pdf',
    'old.pdf',
    'application/pdf',
    700,
    now() - interval '2 days'
  );

set local session_replication_role = origin;

-- The cutover seed reads the rows that already exist.
select public.rebuild_storage_usage_counters();

-- ---------------------------------------------------------------------------
-- The seed and the composer's reads
-- ---------------------------------------------------------------------------

select is(
  (select mismatch_count from public.reconcile_storage_quotas()),
  0::bigint,
  'reconciliation reports zero drift after the seed'
);

set local role authenticated;

select is(
  (select total_used_bytes from public.chat_attachment_allowance()),
  1200::bigint,
  'the allowance reads the member lifetime counter'
);

select is(
  (select today_used_bytes from public.chat_attachment_allowance()),
  500::bigint,
  'the allowance reads the member daily counter'
);

select is(
  (select project_used_bytes from public.chat_attachment_allowance()),
  1200::bigint,
  'the allowance reads the project lifetime counter'
);

reset role;

-- ---------------------------------------------------------------------------
-- Storage: two-step upload counts once, replay counts nothing, delete returns
-- ---------------------------------------------------------------------------

set local role service_role;

insert into storage.objects (id, bucket_id, name, owner)
values (
  '00000000-0000-0000-0000-000000260601',
  'post-images',
  '00000000-0000-0000-0000-000000260101/two-step.png',
  '00000000-0000-0000-0000-000000260101'
);

select is(
  (
    select bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
       and owner_key = '00000000-0000-0000-0000-000000260101'
  ),
  200::bigint,
  'the metadata-less first Storage write does not move the counter'
);

update storage.objects
   set metadata = '{"size": 42}'::jsonb
 where id = '00000000-0000-0000-0000-000000260601';

select is(
  (
    select bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
       and owner_key = '00000000-0000-0000-0000-000000260101'
  ),
  242::bigint,
  'the metadata write adds the stored bytes once'
);

update storage.objects
   set metadata = '{"size": 42}'::jsonb
 where id = '00000000-0000-0000-0000-000000260601';

select is(
  (
    select bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
       and owner_key = '00000000-0000-0000-0000-000000260101'
  ),
  242::bigint,
  'replaying the same metadata update does not increment the counter again'
);

insert into storage.objects (id, bucket_id, name, owner)
values (
  '00000000-0000-0000-0000-000000260602',
  'post-images',
  '00000000-0000-0000-0000-000000260101/refused.png',
  '00000000-0000-0000-0000-000000260101'
);

reset role;
update public.app_settings set post_image_member_bytes = 242 where id;
set local role service_role;

select throws_ok(
  $$
    update storage.objects
       set metadata = '{"size": 1}'::jsonb
     where id = '00000000-0000-0000-0000-000000260602'
  $$,
  '53400',
  'post image member storage is full',
  'a metadata update over the counter ceiling is refused'
);

select is(
  (
    select bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
       and owner_key = '00000000-0000-0000-0000-000000260101'
  ),
  242::bigint,
  'the refused upload leaves the counter unchanged'
);

delete from storage.objects
 where id = '00000000-0000-0000-0000-000000260601';

select is(
  (
    select bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
       and owner_key = '00000000-0000-0000-0000-000000260101'
  ),
  200::bigint,
  'deleting the object returns its bytes to the member counter'
);

-- ---------------------------------------------------------------------------
-- Chat attachments: insert increments, delete decrements
-- ---------------------------------------------------------------------------

reset role;
update public.app_settings
   set post_image_member_bytes = 104857600,
       post_image_project_bytes = 524288000
 where id;

set local role service_role;

insert into storage.objects (id, bucket_id, name, owner, metadata)
values (
  '00000000-0000-0000-0000-000000260603',
  'chat-attachments',
  '00000000-0000-0000-0000-000000260201/00000000-0000-0000-0000-000000260503/new.pdf',
  '00000000-0000-0000-0000-000000260101',
  '{"size": 50}'::jsonb
);

reset role;
set local role authenticated;

insert into public.chat_attachments
  (message_id, uploader_id, storage_path, file_name, mime_type, byte_size)
values (
  '00000000-0000-0000-0000-000000260301',
  '00000000-0000-0000-0000-000000260101',
  '00000000-0000-0000-0000-000000260201/00000000-0000-0000-0000-000000260503/new.pdf',
  'new.pdf',
  'application/pdf',
  50
);

reset role;

select results_eq(
  $$
    select subject, window_name, bytes
      from public.chat_attachment_usage
     where (subject = 'u:00000000-0000-0000-0000-000000260101' and window_name in ('daily', 'lifetime'))
        or (subject = 'project' and window_name = 'lifetime')
     order by subject, window_name
  $$,
  $$
    values
      ('project'::text, 'lifetime'::text, 1250::bigint),
      ('u:00000000-0000-0000-0000-000000260101', 'daily', 550::bigint),
      ('u:00000000-0000-0000-0000-000000260101', 'lifetime', 1250::bigint)
  $$,
  'an attachment insert moves the daily, member lifetime and project counters'
);

set local role authenticated;

delete from public.chat_attachments
 where storage_path =
   '00000000-0000-0000-0000-000000260201/00000000-0000-0000-0000-000000260503/new.pdf';

reset role;

select results_eq(
  $$
    select subject, window_name, bytes
      from public.chat_attachment_usage
     where (subject = 'u:00000000-0000-0000-0000-000000260101' and window_name in ('daily', 'lifetime'))
        or (subject = 'project' and window_name = 'lifetime')
     order by subject, window_name
  $$,
  $$
    values
      ('project'::text, 'lifetime'::text, 1200::bigint),
      ('u:00000000-0000-0000-0000-000000260101', 'daily', 500::bigint),
      ('u:00000000-0000-0000-0000-000000260101', 'lifetime', 1200::bigint)
  $$,
  'deleting the attachment returns the daily, member lifetime and project bytes'
);

reset role;
select set_config('storage.allow_delete_query', 'true', true);
set local role service_role;

delete from storage.objects
 where id = '00000000-0000-0000-0000-000000260603';

select results_eq(
  $$
    select owner_key, bytes
      from public.storage_bucket_usage
     where bucket_id = 'chat-attachments'
     order by owner_key
  $$,
  $$
    values
      ('00000000-0000-0000-0000-000000260101'::text, 500::bigint),
      ('project', 500::bigint)
  $$,
  'deleting a chat object returns its bytes to the bucket counters'
);

reset role;

-- ---------------------------------------------------------------------------
-- Reconciliation, corruption, the nightly sweep and rebuild
-- ---------------------------------------------------------------------------

select is(
  (select mismatch_count from public.reconcile_storage_quotas()),
  0::bigint,
  'reconciliation reports zero drift after the mixed insert, delete and refusal run'
);

update public.storage_bucket_usage
   set bytes = bytes + 7
 where bucket_id = 'post-images'
   and owner_key = '00000000-0000-0000-0000-000000260101';

select is(
  (select mismatch_count from public.reconcile_storage_quotas()),
  1::bigint,
  'a deliberately corrupted Storage counter is reported as one mismatch'
);

select is(
  (
    select (mismatches -> 0 ->> 'driftBytes')::bigint
      from public.reconcile_storage_quotas()
  ),
  7::bigint,
  'the reported drift carries the corrupted counter difference'
);

update public.chat_attachment_usage
   set bytes = bytes + 3
 where subject = 'project'
   and window_name = 'lifetime';

select is(
  (select mismatch_count from public.reconcile_storage_quotas()),
  2::bigint,
  'a deliberately corrupted chat attachment counter is reported beside the Storage one'
);

insert into public.chat_attachment_usage
  (subject, window_name, window_start, bytes)
values (
  'u:00000000-0000-0000-0000-000000260101',
  'daily',
  private.damascus_day_start() - interval '1 day',
  9
);

select is(
  public.sweep_storage_quota_counters(),
  2::bigint,
  'the nightly sweep prunes old daily rows and returns the mismatch count'
);

select is(
  (
    select count(*)::integer
      from public.chat_attachment_usage
     where window_name = 'daily'
       and window_start < private.damascus_day_start()
  ),
  0,
  'the nightly sweep removes old daily counter rows'
);

select public.rebuild_storage_usage_counters();

select is(
  (select mismatch_count from public.reconcile_storage_quotas()),
  0::bigint,
  'rebuild_storage_usage_counters repairs the drifted counters'
);

select is(
  public.sweep_storage_quota_counters(),
  0::bigint,
  'the nightly sweep reports zero drift once the counters agree'
);

select * from finish();

rollback;
