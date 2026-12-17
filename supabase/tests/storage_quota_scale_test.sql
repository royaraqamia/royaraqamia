-- Scale assertions for the maintained quota counters (#2618).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- With 100,000 storage objects and 100,000 chat attachment rows present, a
-- Storage upload and a chat_attachment_allowance() call must not sequentially
-- scan either full relation. The per-transaction statistics prove the trigger
-- and the read touched no full table, and EXPLAIN (ANALYZE, BUFFERS) proves the
-- counter lookups/upserts read a constant number of index buffers. The file
-- rolls back.

begin;

create extension if not exists pgtap;

select plan(8);

create function pg_temp.xact_seq(p_rel regclass)
returns table (seq_scan bigint, seq_tup_read bigint)
language sql
as $$
  select coalesce((
           select s.seq_scan::bigint
             from pg_stat_xact_user_tables s
            where s.relid = p_rel
         ), 0),
         coalesce((
           select s.seq_tup_read::bigint
             from pg_stat_xact_user_tables s
            where s.relid = p_rel
         ), 0);
$$;

create function pg_temp.explain_json(p_sql text)
returns jsonb
language plpgsql
as $$
declare
  v jsonb;
begin
  execute 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || p_sql into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- 100,000 rows in each ledger
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000270101')::text,
  true
);

set local session_replication_role = replica;

insert into public.users (id, email, username)
values (
  '00000000-0000-0000-0000-000000270101',
  'quota-scale@example.invalid',
  'quota-scale'
);
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);

insert into public.chat_conversations (id, kind, status, created_by)
values (
  '00000000-0000-0000-0000-000000270201',
  'direct',
  'active',
  '00000000-0000-0000-0000-000000270101'
);

insert into public.chat_participants (conversation_id, user_id, role, status)
values (
  '00000000-0000-0000-0000-000000270201',
  '00000000-0000-0000-0000-000000270101',
  'owner',
  'active'
);

insert into public.chat_messages (id, conversation_id, sender_id, body, created_at)
values (
  '00000000-0000-0000-0000-000000270301',
  '00000000-0000-0000-0000-000000270201',
  '00000000-0000-0000-0000-000000270101',
  'مقياس',
  now()
);

insert into storage.objects (id, bucket_id, name, owner, metadata)
select gen_random_uuid(),
       'post-images',
       '00000000-0000-0000-0000-000000270101/seed-' || lpad(g::text, 6, '0') || '.png',
       '00000000-0000-0000-0000-000000270101',
       '{"size": 1}'::jsonb
  from generate_series(1, 100000) as g;

insert into public.chat_attachments
  (message_id, uploader_id, storage_path, file_name, mime_type, byte_size, created_at)
select '00000000-0000-0000-0000-000000270301',
       '00000000-0000-0000-0000-000000270101',
       'scale/' || g::text || '.pdf',
       'scale.pdf',
       'application/pdf',
       1,
       now()
  from generate_series(1, 100000) as g;

set local session_replication_role = origin;

select public.rebuild_storage_usage_counters();

select is(
  (select mismatch_count from public.reconcile_storage_quotas()),
  0::bigint,
  'the counters agree with both 100,000-row ledgers after the seed'
);

-- ---------------------------------------------------------------------------
-- An upload with 100,000 objects in the bucket
-- ---------------------------------------------------------------------------

select set_config(
  'test.up_so_before',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('storage.objects'::regclass)),
  true
);
select set_config(
  'test.up_ch_before',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('chat_attachments'::regclass)),
  true
);

insert into storage.objects (id, bucket_id, name, owner)
values (
  '00000000-0000-0000-0000-000000270401',
  'post-images',
  '00000000-0000-0000-0000-000000270101/new.png',
  '00000000-0000-0000-0000-000000270101'
);

update storage.objects
   set metadata = '{"size": 4}'::jsonb
 where id = '00000000-0000-0000-0000-000000270401';

select set_config(
  'test.up_so_after',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('storage.objects'::regclass)),
  true
);
select set_config(
  'test.up_ch_after',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('chat_attachments'::regclass)),
  true
);

select ok(
  current_setting('test.up_so_before') = current_setting('test.up_so_after')
    and current_setting('test.up_ch_before') = current_setting('test.up_ch_after'),
  'a two-step upload amid 100,000 rows seq-scans neither full relation'
);

select is(
  (
    select bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
       and owner_key = 'project'
  ),
  100004::bigint,
  'the upload moves the project counter by the stored size'
);

-- ---------------------------------------------------------------------------
-- The composer's allowance with 100,000 attachment rows
-- ---------------------------------------------------------------------------

set local role authenticated;

select set_config(
  'test.al_ch_before',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('chat_attachments'::regclass)),
  true
);
select set_config(
  'test.al_so_before',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('storage.objects'::regclass)),
  true
);

select set_config(
  'test.allowance',
  (
    select format('%s/%s/%s', today_used_bytes, total_used_bytes, project_used_bytes)
      from public.chat_attachment_allowance()
  ),
  true
);

select set_config(
  'test.al_ch_after',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('chat_attachments'::regclass)),
  true
);
select set_config(
  'test.al_so_after',
  (select format('%s:%s', seq_scan, seq_tup_read) from pg_temp.xact_seq('storage.objects'::regclass)),
  true
);

reset role;

select ok(
  current_setting('test.al_ch_before') = current_setting('test.al_ch_after')
    and current_setting('test.al_so_before') = current_setting('test.al_so_after'),
  'chat_attachment_allowance() seq-scans neither full relation at 100,000 rows'
);

select is(
  current_setting('test.allowance'),
  '100000/100000/100000',
  'chat_attachment_allowance() answers the 100,000-row counters'
);

-- ---------------------------------------------------------------------------
-- EXPLAIN: the counter reads and upsert are bounded index work
-- ---------------------------------------------------------------------------

select ok(
  position('Seq Scan' in p::text) = 0
    and coalesce((p -> 0 -> 'Plan' ->> 'Shared Hit Blocks')::bigint, 0)
      + coalesce((p -> 0 -> 'Plan' ->> 'Shared Read Blocks')::bigint, 0) <= 20,
  'the bucket counter lookup reads a constant number of buffers with no Seq Scan'
)
from (
  select pg_temp.explain_json(
    $$ select bytes
         from public.storage_bucket_usage
        where bucket_id = 'post-images'
          and owner_key = 'project' $$
  ) as p
) as plan;

select ok(
  position('Seq Scan' in p::text) = 0
    and coalesce((p -> 0 -> 'Plan' ->> 'Shared Hit Blocks')::bigint, 0)
      + coalesce((p -> 0 -> 'Plan' ->> 'Shared Read Blocks')::bigint, 0) <= 20,
  'the chat attachment counter lookup reads a constant number of buffers with no Seq Scan'
)
from (
  select pg_temp.explain_json(
    $$ select bytes
         from public.chat_attachment_usage
        where subject = 'u:00000000-0000-0000-0000-000000270101'
          and window_name = 'lifetime'
          and window_start = '-infinity' $$
  ) as p
) as plan;

select ok(
  position('Seq Scan' in p::text) = 0
    and coalesce((p -> 0 -> 'Plan' ->> 'Shared Hit Blocks')::bigint, 0)
      + coalesce((p -> 0 -> 'Plan' ->> 'Shared Read Blocks')::bigint, 0) <= 30,
  'the counter upsert is index-only work with no Seq Scan'
)
from (
  select pg_temp.explain_json(
    $$ insert into public.storage_bucket_usage as u (bucket_id, owner_key, bytes)
       values ('__explain_probe__', 'project', 1)
       on conflict (bucket_id, owner_key)
       do update set bytes = u.bytes + excluded.bytes, updated_at = now() $$
  ) as p
) as plan;

select * from finish();

rollback;
