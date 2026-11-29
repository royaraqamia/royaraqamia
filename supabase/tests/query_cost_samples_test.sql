-- The bounded cost series: a snapshot, its clock, its delta and its window.
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The counter itself cannot be seeded from a test (it is an extension view), so
-- this file proves the two boundaries a reviewer can actually rely on: the
-- sweep keeps 90 days of samples and the delta read is a difference between two
-- stored days, with the reset clock carried in both. The snapshot's own top-N
-- selection is verified by the migration's documentation and by the daily run;
-- a fabricated pg_stat_statements row is not a measurement.

begin;

create extension if not exists pgtap;

select plan(30);

-- --------------------------------------------------------------------------
-- The pieces a reader can depend on
-- --------------------------------------------------------------------------

select ok(
  to_regclass('public.db_query_samples') is not null,
  'the query sample table exists'
);

select ok(
  to_regclass('public.origin_samples') is not null,
  'the origin sample table exists'
);

select ok(
  to_regclass('public.idx_db_query_samples_day') is not null,
  'the query read and sweep have a day index'
);

select ok(
  to_regclass('public.idx_db_query_samples_query') is not null,
  'the delta can join on query identity'
);

select ok(
  to_regclass('public.idx_origin_samples_day') is not null,
  'the origin read and sweep have a day index'
);

select ok(
  to_regprocedure('public.snapshot_db_query_samples()') is not null,
  'the nightly snapshot writer exists'
);

select ok(
  to_regprocedure('public.sweep_db_query_samples()') is not null,
  'the query sample sweep exists'
);

select ok(
  to_regprocedure('public.sweep_origin_samples()') is not null,
  'the origin sample sweep exists'
);

select ok(
  to_regprocedure('public.db_query_cost_delta(text, date, date)') is not null,
  'the day A vs day B delta exists'
);

select ok(
  exists (select 1 from cron.job where jobname = 'db-query-samples-snapshot'),
  'the query snapshot is scheduled'
);

select ok(
  exists (select 1 from cron.job where jobname = 'origin-samples-sweep'),
  'the origin sweep is scheduled'
);

select ok(
  exists (
    select 1
      from cron.job j
      join public.scheduled_job_expectation e on e.jobid = j.jobid
     where j.jobname = 'db-query-samples-snapshot'
  ),
  'the query snapshot declares a health expectation'
);

select ok(
  exists (
    select 1
      from cron.job j
      join public.scheduled_job_expectation e on e.jobid = j.jobid
     where j.jobname = 'origin-samples-sweep'
  ),
  'the origin sweep declares a health expectation'
);

select ok(
  has_table_privilege('service_role', 'public.db_query_samples', 'SELECT'),
  'the service role can read query samples'
);

select ok(
  not has_table_privilege('authenticated', 'public.db_query_samples', 'SELECT'),
  'a member cannot read query samples'
);

select ok(
  has_table_privilege('service_role', 'public.origin_samples', 'INSERT'),
  'the workflow can write origin samples through the service role'
);

select ok(
  not has_table_privilege('anon', 'public.origin_samples', 'INSERT'),
  'an anonymous client cannot write origin samples'
);

-- --------------------------------------------------------------------------
-- The shape: a sample carries its clock, and a window is a real window
-- --------------------------------------------------------------------------

select throws_ok(
  $$insert into public.db_query_samples
      (day, lens, rank_no, queryid, query, calls, total_exec_ms, mean_exec_ms, rows, stats_reset, dealloc)
    values (current_date, 'unknown', 1, 1, 'select 1', 1, 0, 0, 0, now(), 0)$$,
  '23514',
  null,
  'an unknown lens is refused'
);

select throws_ok(
  $$insert into public.db_query_samples
      (day, lens, rank_no, queryid, query, calls, total_exec_ms, mean_exec_ms, rows, stats_reset, dealloc)
    values (current_date, 'mean', 1, 1, 'select 1', 1, 0, 0, 0, null, 0)$$,
  '23502',
  null,
  'a sample without stats_reset is refused'
);

select throws_ok(
  $$insert into public.origin_samples
      (day, window_seconds, requests, rps, p50_ms, p95_ms, errors_5xx)
    values (current_date, 0, 0, 0, 0, 0, 0)$$,
  '23514',
  null,
  'a zero-length origin window is refused'
);

-- --------------------------------------------------------------------------
-- Fixtures: two expired days, two fresh days, and two comparable shapes
-- --------------------------------------------------------------------------

insert into public.db_query_samples
  (day, lens, rank_no, queryid, query, calls, total_exec_ms, mean_exec_ms, rows, stats_reset, dealloc)
values
  (current_date - 91, 'mean', 1, 1001, 'select expired shape',
     500, 1000, 2, 5, '2026-07-18 08:00:00+00'::timestamptz, 16),
  (current_date - 89, 'mean', 1, 1002, 'select fresh shape',
     500, 2000, 4, 6, '2026-07-18 08:00:00+00'::timestamptz, 16),
  (current_date - 7, 'mean', 1, 2001, 'select notifications where user_id=$1',
     500, 1000, 5, 10, '2026-07-18 08:00:00+00'::timestamptz, 16),
  (current_date, 'mean', 1, 2001, 'select notifications where user_id=$1',
     500, 1600, 8, 10, '2026-11-28 08:00:00+00'::timestamptz, 17),
  (current_date - 7, 'busy', 1, 3001, 'select mcp_catalog_servers where published',
     200, 800, 4, 2, '2026-07-18 08:00:00+00'::timestamptz, 16),
  (current_date, 'busy', 1, 3001, 'select mcp_catalog_servers where published',
     200, 800, 4, 2, '2026-07-18 08:00:00+00'::timestamptz, 16),
  (current_date - 7, 'total', 1, 4001, 'select deallocated shape',
     10, 500, 50, 1, '2026-07-18 08:00:00+00'::timestamptz, 16),
  (current_date, 'total', 1, 4001, 'select deallocated shape',
     10, 500, 50, 1, '2026-07-18 08:00:00+00'::timestamptz, 17);

insert into public.origin_samples
  (day, window_seconds, requests, rps, p50_ms, p95_ms, errors_5xx, memory_mb)
values
  (current_date - 91, 3600, 100, 0.03, 20, 80, 0, 900),
  (current_date - 89, 3600, 100, 0.03, 20, 80, 0, 900);

select public.sweep_db_query_samples();
select public.sweep_origin_samples();

-- --------------------------------------------------------------------------
-- Retention: 90 days, not 91
-- --------------------------------------------------------------------------

select is(
  (select count(*)::bigint from public.db_query_samples where queryid = 1001),
  0::bigint,
  'a query sample past 90 days is swept'
);

select is(
  (select count(*)::bigint from public.db_query_samples where queryid = 1002),
  1::bigint,
  'a query sample inside 90 days stays'
);

select is(
  (select count(*)::bigint from public.origin_samples where day = current_date - 91),
  0::bigint,
  'an origin sample past 90 days is swept'
);

select is(
  (select count(*)::bigint from public.origin_samples where day = current_date - 89),
  1::bigint,
  'an origin sample inside 90 days stays'
);

-- --------------------------------------------------------------------------
-- The delta: two stored days, not the cumulative counter
-- --------------------------------------------------------------------------

select is(
  (select delta_ms
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'mean'),
  3::double precision,
  'a named shape reads mean ms on day A vs day B'
);

select is(
  (select calls_a
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'mean'),
  500::bigint,
  'the delta carries the day A call count'
);

select ok(
  (select reset_between
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'mean'),
  'a reset between two samples is reported'
);

select ok(
  (select reset_between
     from public.db_query_cost_delta('deallocated shape', current_date - 7, current_date)
    where lens = 'total'),
  'a deallocation between samples is reported'
);

select ok(
  not (select reset_between
         from public.db_query_cost_delta('mcp_catalog_servers', current_date - 7, current_date)
        where lens = 'busy'),
  'an unchanged clock reads as comparable'
);

select is(
  (select delta_ms
     from public.db_query_cost_delta('mcp_catalog_servers', current_date - 7, current_date)
    where lens = 'busy'),
  0::double precision,
  'a shape inside one clock window compares to zero change'
);

select * from finish();

rollback;
