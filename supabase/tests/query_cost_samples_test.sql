-- The cost series: counters, the window they define, and the 90-day window.
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The counter itself cannot be seeded from a test (it is an extension view), so
-- this file proves the boundaries a reviewer can rely on: the snapshot's writer
-- keeps one row per shape and role, the reader's window is the difference of two
-- stored days, a first appearance is `is_new` rather than absent, and the sweep
-- keeps 90 days. The writer's own top-N selection is gone by design (#2192): the
-- lens is a read-time query now, and the daily run is what proves the snapshot.

begin;

create extension if not exists pgtap;

select plan(35);

-- --------------------------------------------------------------------------
-- The pieces a reader can depend on
-- --------------------------------------------------------------------------

select ok(
  to_regclass('public.db_query_counters') is not null,
  'the counter series exists'
);

select ok(
  to_regclass('public.db_query_shapes') is not null,
  'the query shape dimension exists'
);

select ok(
  to_regclass('public.db_query_snapshot_days') is not null,
  'the day header and its clock exist'
);

select ok(
  to_regclass('public.db_query_samples') is not null,
  'the retired lens table is kept for its window'
);

select ok(
  to_regclass('public.idx_db_query_counters_query') is not null,
  'the window read can join a shape to its previous day'
);

select ok(
  to_regprocedure('public.snapshot_db_query_samples()') is not null,
  'the nightly snapshot writer exists'
);

select ok(
  to_regprocedure('public.sweep_db_query_samples()') is not null,
  'the series sweep exists'
);

select ok(
  to_regprocedure('public.db_query_cost_delta(text, date, date)') is not null,
  'the day A vs day B window reader exists'
);

select ok(
  exists (select 1 from cron.job where jobname = 'db-query-samples-snapshot'),
  'the query snapshot is scheduled'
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
  has_table_privilege('service_role', 'public.db_query_counters', 'SELECT'),
  'the service role can read the counters'
);

select ok(
  not has_table_privilege('authenticated', 'public.db_query_counters', 'SELECT'),
  'a member cannot read the counters'
);

-- --------------------------------------------------------------------------
-- Fixtures: three comparable days, one gap, one expired day, two shapes
-- --------------------------------------------------------------------------

insert into public.db_query_shapes (queryid, query, first_seen, last_seen)
values
  (1001, 'select expired shape', '2026-07-18 08:00:00+00', '2026-07-18 08:00:00+00'),
  (2001, 'select notifications where user_id=$1', '2026-07-18 08:00:00+00', now()),
  (3001, 'select mcp_catalog_servers where published', '2026-07-18 08:00:00+00', now()),
  (5001, 'select get_usage_counters(p_user_id := $1)', now(), now()),
  (6001, 'select idle shape', '2026-07-18 08:00:00+00', now()),
  (8001, 'SELECT wal->>$5 as type', '2026-07-18 08:00:00+00', now());

insert into public.db_query_shapes (queryid, query)
select 7000 + g, 'select gen shape ' || to_char(g, 'FM00')
  from generate_series(1, 25) g;

insert into public.db_query_snapshot_days (day, stats_reset, dealloc, shapes)
values
  -- A week ago: the clock has since moved.
  (current_date - 7, '2026-07-18 08:00:00+00', 16, 4),
  -- Yesterday and today share a clock, so their window is comparable.
  (current_date - 1, '2026-11-28 08:00:00+00', 17, 4),
  (current_date, '2026-11-28 08:00:00+00', 17, 4),
  -- Past the retention window, with one counter to cascade.
  (current_date - 91, '2026-07-18 08:00:00+00', 16, 1);

insert into public.db_query_counters
  (day, queryid, role_name, calls, rows, total_exec_ms, mean_exec_ms)
values
  -- A week ago
  (current_date - 7, 2001, 'authenticated', 500, 10, 2500, 5),
  (current_date - 7, 3001, 'authenticated', 200, 10, 800, 4),
  (current_date - 7, 6001, 'authenticated', 60, 10, 120, 2),
  (current_date - 7, 8001, 'supabase_admin', 1200, 10, 1200, 1),
  -- Yesterday
  (current_date - 1, 2001, 'authenticated', 550, 10, 2800, 5.09),
  (current_date - 1, 3001, 'authenticated', 200, 10, 800, 4),
  (current_date - 1, 6001, 'authenticated', 60, 10, 120, 2),
  (current_date - 1, 8001, 'supabase_admin', 1200, 10, 1200, 1),
  -- Today: notifications grew, the idle shape did not run, and 5001 is new.
  (current_date, 2001, 'authenticated', 600, 10, 4800, 8),
  (current_date, 3001, 'authenticated', 200, 10, 800, 4),
  (current_date, 6001, 'authenticated', 60, 10, 120, 2),
  (current_date, 5001, 'authenticated', 30, 10, 900, 30),
  -- Realtime's WAL reader: the busiest line item, and not an application read.
  (current_date, 8001, 'supabase_admin', 1400, 10, 6200, 4.43);

insert into public.db_query_counters
  (day, queryid, role_name, calls, rows, total_exec_ms, mean_exec_ms)
select current_date, 7000 + g, 'authenticated', 10, 10, (g * 10)::double precision, 1
  from generate_series(1, 25) g;

insert into public.db_query_counters
  (day, queryid, role_name, calls, rows, total_exec_ms, mean_exec_ms)
values (current_date - 91, 1001, 'authenticated', 500, 5, 1000, 2);

-- --------------------------------------------------------------------------
-- Constraints: a counter without its clock is not a sample
-- --------------------------------------------------------------------------

select throws_ok(
  $$insert into public.db_query_snapshot_days (day, stats_reset, dealloc)
    values (current_date + 1, null, 0)$$,
  '23502',
  null,
  'a snapshot day without stats_reset is refused'
);

select throws_ok(
  $$insert into public.db_query_counters
      (day, queryid, role_name, calls, rows, total_exec_ms, mean_exec_ms)
    values (current_date, 2001, 'authenticated', -1, 0, 0, 0)$$,
  '23514',
  null,
  'a negative call count is refused'
);

select public.sweep_db_query_samples();

-- --------------------------------------------------------------------------
-- Retention: 90 days, not 91
-- --------------------------------------------------------------------------

select is(
  (select count(*)::bigint from public.db_query_samples where queryid = 1001),
  0::bigint,
  'a retired lens sample past 90 days is swept'
);

select is(
  (select count(*)::bigint from public.db_query_snapshot_days where day = current_date - 91),
  0::bigint,
  'a snapshot day past 90 days is swept'
);

select is(
  (select count(*)::bigint from public.db_query_counters where day = current_date - 91),
  0::bigint,
  'the counters of an expired day are swept with it'
);

-- --------------------------------------------------------------------------
-- The window: two stored days, not the cumulative counter
-- --------------------------------------------------------------------------

select is(
  (select delta_ms
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'mean' and queryid = 2001),
  3::double precision,
  'a named shape reads the change in its own average'
);

select is(
  (select calls_a
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'total' and queryid = 2001),
  500::bigint,
  'the window carries the day A call count'
);

select is(
  (select window_calls
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'total' and queryid = 2001),
  100::bigint,
  'the window carries the calls added between the two days'
);

select is(
  (select round(window_mean_ms::numeric, 2)
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'total' and queryid = 2001),
  23.00::numeric,
  'the window mean is the window time divided by the window calls'
);

select ok(
  (select reset_between
     from public.db_query_cost_delta('notifications where user_id', current_date - 7, current_date)
    where lens = 'mean' and queryid = 2001),
  'a clock that moved between the two days is reported'
);

select ok(
  not (select reset_between
         from public.db_query_cost_delta('notifications where user_id', current_date - 1, current_date)
        where lens = 'mean' and queryid = 2001),
  'two days under one clock read as comparable'
);

select ok(
  (select is_new
     from public.db_query_cost_delta('get_usage_counters', current_date - 1, current_date)
    where lens = 'app'),
  'a shape absent yesterday is reported as new, not dropped'
);

select is(
  (select calls_a
     from public.db_query_cost_delta('get_usage_counters', current_date - 1, current_date)
    where lens = 'app'),
  0::bigint,
  'a new shape has no day A calls'
);

select is(
  (select mean_a_ms
     from public.db_query_cost_delta('get_usage_counters', current_date - 1, current_date)
    where lens = 'app'),
  0::double precision,
  'a new shape has no day A mean'
);

select is(
  (select window_calls
     from public.db_query_cost_delta('get_usage_counters', current_date - 1, current_date)
    where lens = 'app'),
  30::bigint,
  'a new shape still carries its window'
);

select ok(
  (select delta_ms is null
     from public.db_query_cost_delta('get_usage_counters', current_date - 1, current_date)
    where lens = 'app'),
  'a new shape has no delta to subtract'
);

select is(
  (select count(*)::bigint
     from public.db_query_cost_delta('idle shape', current_date - 1, current_date)),
  0::bigint,
  'a shape that did not run holds no slot'
);

select is(
  (select count(*)::bigint
     from public.db_query_cost_delta('', current_date - 1, current_date)
    where lens = 'app' and queryid = 8001),
  0::bigint,
  'the app lens keeps platform plumbing out'
);

select is(
  (select count(*)::bigint
     from public.db_query_cost_delta('', current_date - 1, current_date)
    where lens = 'total' and queryid = 8001),
  1::bigint,
  'the total lens still reports platform plumbing'
);

select is(
  (select count(*)::bigint
     from public.db_query_cost_delta('', current_date - 1, current_date)
    where lens = 'total'),
  20::bigint,
  'the total lens is twenty shapes, whatever the day holds'
);

select is(
  (select count(*)::bigint
     from public.db_query_cost_delta('', current_date - 1, current_date)
    where lens = 'app'),
  20::bigint,
  'the app lens is twenty shapes'
);

select ok(
  (select bool_and(is_new) and bool_and(reset_between)
     from public.db_query_cost_delta('', current_date - 2, current_date)),
  'a missing day A is a first appearance on an unknown clock'
);

select is(
  (select count(*)::bigint
     from public.db_query_cost_delta('gen shape 01', current_date - 1, current_date)
    where lens = 'total'),
  1::bigint,
  'a named shape outside the top twenty is still reported'
);

select * from finish();

rollback;
