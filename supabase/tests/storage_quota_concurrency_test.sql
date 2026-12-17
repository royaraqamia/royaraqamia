-- Concurrency assertions for the maintained quota counters (#2618).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- Two uploads run on separate connections. Same-owner and different-owner
-- uploads both finish with counters equal to the ledger sum, a blocked upload
-- waits on the counter row (not a bucket scan), and the trigger carries no
-- advisory lock. The committed dblink fixtures are removed before the file
-- rolls back.

begin;

create extension if not exists pgtap;
create extension if not exists dblink;

select plan(9);

select dblink_connect('quota_setup', format('host=%s port=%s dbname=%s user=postgres password=postgres', inet_server_addr(), current_setting('port'), current_database()));

select dblink_exec(
  'quota_setup',
  $setup$
    set storage.allow_delete_query = 'true';

    insert into public.users (id, email, username)
    values
      ('00000000-0000-0000-0000-000000280101', 'quota-conc-a@example.invalid', 'quota-conc-a'),
      ('00000000-0000-0000-0000-000000280102', 'quota-conc-b@example.invalid', 'quota-conc-b')
    on conflict (id) do nothing;

    insert into auth.users (id, email, email_confirmed_at)
    values
      ('00000000-0000-0000-0000-000000280101', 'quota-conc-a@example.invalid', now()),
      ('00000000-0000-0000-0000-000000280102', 'quota-conc-b@example.invalid', now())
    on conflict (id) do nothing;

    delete from storage.objects
     where bucket_id = 'post-images'
       and (
         name like '00000000-0000-0000-0000-000000280101/conc-%'
         or name like '00000000-0000-0000-0000-000000280102/conc-%'
       );

    select public.rebuild_storage_usage_counters();
  $setup$
);

select dblink_connect('quota_s1', format('host=%s port=%s dbname=%s user=postgres password=postgres', inet_server_addr(), current_setting('port'), current_database()));
select dblink_connect('quota_s2', format('host=%s port=%s dbname=%s user=postgres password=postgres', inet_server_addr(), current_setting('port'), current_database()));

select dblink_send_query(
  'quota_s1',
  $q$ with ins as (
        insert into storage.objects (id, bucket_id, name, owner, metadata)
        values (
          '00000000-0000-0000-0000-000000280201',
          'post-images',
          '00000000-0000-0000-0000-000000280101/conc-same-1.png',
          '00000000-0000-0000-0000-000000280101',
          '{"size": 100}'::jsonb
        )
        returning 1
      )
      select count(*)::bigint from ins $q$
);

select dblink_send_query(
  'quota_s2',
  $q$ with ins as (
        insert into storage.objects (id, bucket_id, name, owner, metadata)
        values (
          '00000000-0000-0000-0000-000000280202',
          'post-images',
          '00000000-0000-0000-0000-000000280101/conc-same-2.png',
          '00000000-0000-0000-0000-000000280101',
          '{"size": 200}'::jsonb
        )
        returning 1
      )
      select count(*)::bigint from ins $q$
);

select set_config(
  'test.same_1',
  (select n::text from dblink_get_result('quota_s1') as t(n bigint)),
  true
);
select set_config(
  'test.same_2',
  (select n::text from dblink_get_result('quota_s2') as t(n bigint)),
  true
);

select is(
  current_setting('test.same_1') || '/' || current_setting('test.same_2'),
  '1/1',
  'two concurrent uploads for one owner both succeed'
);

select results_eq(
  $$
    select owner_key, bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
     order by owner_key
  $$,
  $$
    select owner_key, sum(bytes)::bigint as bytes
      from (
        select 'project'::text as owner_key,
               (o.metadata->>'size')::bigint as bytes
          from storage.objects o
         where o.bucket_id = 'post-images'
        union all
        select (storage.foldername(o.name))[1],
               (o.metadata->>'size')::bigint
          from storage.objects o
         where o.bucket_id = 'post-images'
           and coalesce((storage.foldername(o.name))[1], '') <> ''
      ) ledger
     group by owner_key
     order by owner_key
  $$,
  'same-owner concurrent uploads leave the owner and project counters equal to sum(bytes)'
);

select dblink_disconnect('quota_s1');
select dblink_disconnect('quota_s2');

select dblink_connect('quota_d1', format('host=%s port=%s dbname=%s user=postgres password=postgres', inet_server_addr(), current_setting('port'), current_database()));
select dblink_connect('quota_d2', format('host=%s port=%s dbname=%s user=postgres password=postgres', inet_server_addr(), current_setting('port'), current_database()));

select dblink_send_query(
  'quota_d1',
  $q$ with ins as (
        insert into storage.objects (id, bucket_id, name, owner, metadata)
        values (
          '00000000-0000-0000-0000-000000280203',
          'post-images',
          '00000000-0000-0000-0000-000000280101/conc-diff-1.png',
          '00000000-0000-0000-0000-000000280101',
          '{"size": 300}'::jsonb
        )
        returning 1
      )
      select count(*)::bigint from ins $q$
);

select dblink_send_query(
  'quota_d2',
  $q$ with ins as (
        insert into storage.objects (id, bucket_id, name, owner, metadata)
        values (
          '00000000-0000-0000-0000-000000280204',
          'post-images',
          '00000000-0000-0000-0000-000000280102/conc-diff-2.png',
          '00000000-0000-0000-0000-000000280102',
          '{"size": 400}'::jsonb
        )
        returning 1
      )
      select count(*)::bigint from ins $q$
);

select set_config(
  'test.diff_1',
  (select n::text from dblink_get_result('quota_d1') as t(n bigint)),
  true
);
select set_config(
  'test.diff_2',
  (select n::text from dblink_get_result('quota_d2') as t(n bigint)),
  true
);

select is(
  current_setting('test.diff_1') || '/' || current_setting('test.diff_2'),
  '1/1',
  'two concurrent uploads for different owners both succeed'
);

select results_eq(
  $$
    select owner_key, bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
     order by owner_key
  $$,
  $$
    select owner_key, sum(bytes)::bigint as bytes
      from (
        select 'project'::text as owner_key,
               (o.metadata->>'size')::bigint as bytes
          from storage.objects o
         where o.bucket_id = 'post-images'
        union all
        select (storage.foldername(o.name))[1],
               (o.metadata->>'size')::bigint
          from storage.objects o
         where o.bucket_id = 'post-images'
           and coalesce((storage.foldername(o.name))[1], '') <> ''
      ) ledger
     group by owner_key
     order by owner_key
  $$,
  'different-owner concurrent uploads leave every owner and project counter equal to sum(bytes)'
);

select dblink_disconnect('quota_d1');
select dblink_disconnect('quota_d2');

-- Hold the project counter row in a real second transaction, then upload from
-- another: the upload waits on that counter row and completes when it commits.
select dblink_connect('quota_holder', format('host=%s port=%s dbname=%s user=postgres password=postgres', inet_server_addr(), current_setting('port'), current_database()));
select dblink_connect('quota_blocked', format('host=%s port=%s dbname=%s user=postgres password=postgres', inet_server_addr(), current_setting('port'), current_database()));

select dblink_exec('quota_holder', 'begin');

select set_config(
  'test.holder',
  (
    select count(*)::text
      from dblink(
        'quota_holder',
        $$ select bytes
             from public.storage_bucket_usage
            where bucket_id = 'post-images'
              and owner_key = 'project'
            for update $$
      ) as t(bytes bigint)
  ),
  true
);

select dblink_send_query(
  'quota_blocked',
  $q$ with ins as (
        insert into storage.objects (id, bucket_id, name, owner, metadata)
        values (
          '00000000-0000-0000-0000-000000280205',
          'post-images',
          '00000000-0000-0000-0000-000000280101/conc-lock.png',
          '00000000-0000-0000-0000-000000280101',
          '{"size": 50}'::jsonb
        )
        returning 1
      )
      select count(*)::bigint from ins $q$
);

select pg_sleep(0.2);

select is(
  dblink_is_busy('quota_blocked'),
  1,
  'an upload waits while the project counter row is held by another transaction'
);

select dblink_exec('quota_holder', 'rollback');

select set_config(
  'test.blocked',
  (select n::text from dblink_get_result('quota_blocked') as t(n bigint)),
  true
);

select is(
  current_setting('test.blocked'),
  '1',
  'the blocked upload completes once the counter row lock is released'
);

select results_eq(
  $$
    select owner_key, bytes
      from public.storage_bucket_usage
     where bucket_id = 'post-images'
     order by owner_key
  $$,
  $$
    select owner_key, sum(bytes)::bigint as bytes
      from (
        select 'project'::text as owner_key,
               (o.metadata->>'size')::bigint as bytes
          from storage.objects o
         where o.bucket_id = 'post-images'
        union all
        select (storage.foldername(o.name))[1],
               (o.metadata->>'size')::bigint
          from storage.objects o
         where o.bucket_id = 'post-images'
           and coalesce((storage.foldername(o.name))[1], '') <> ''
      ) ledger
     group by owner_key
     order by owner_key
  $$,
  'the lock-serialised upload leaves the counters equal to sum(bytes)'
);

select ok(
  position(
    'pg_advisory_xact_lock'
    in lower(pg_get_functiondef('private.enforce_storage_quota()'::regprocedure))
  ) = 0,
  'the Storage quota trigger carries no bucket-wide advisory lock'
);

select is(
  (select mismatch_count from public.reconcile_storage_quotas()),
  0::bigint,
  'reconciliation reports zero drift after the concurrent uploads'
);

-- ---------------------------------------------------------------------------
-- Cleanup the committed fixtures before the test transaction rolls back
-- ---------------------------------------------------------------------------

select dblink_exec(
  'quota_setup',
  $cleanup$
    set storage.allow_delete_query = 'true';

    delete from storage.objects
     where bucket_id = 'post-images'
       and (
         name like '00000000-0000-0000-0000-000000280101/conc-%'
         or name like '00000000-0000-0000-0000-000000280102/conc-%'
       );

    delete from public.users
     where id in (
       '00000000-0000-0000-0000-000000280101',
       '00000000-0000-0000-0000-000000280102'
     );

    delete from auth.users
     where id in (
       '00000000-0000-0000-0000-000000280101',
       '00000000-0000-0000-0000-000000280102'
     );

    select public.rebuild_storage_usage_counters();
  $cleanup$
);

select dblink_disconnect('quota_setup');
select dblink_disconnect('quota_holder');
select dblink_disconnect('quota_blocked');

select * from finish();

rollback;
