-- ============================================================
-- db_query_samples: a cumulative counter becomes a series (#2036)
--
-- `pg_stat_statements` is one cumulative table whose clock has not been reset
-- since 2026-07-18. Read today, its top-by-total-time list mixes a query that no
-- longer exists in the tree with a catalogue read whose index was added after
-- the statistic was recorded. A mean with no window is not a baseline, and
-- resetting the counter would destroy the only history the project has.
--
-- The contract here is the same one `perf_samples` uses for the browser
-- (ADR-0228): a scheduled writer, a day key, a retention rule and a reader that
-- compares two windows. Nothing calls `pg_stat_statements_reset()`.
--
-- 1. **Three lenses, top 20 each.** Total time, mean time, and mean time for
--    shapes with more than 100 calls. The busy lens is the one that keeps
--    one-off DDL and maintenance from crowding out a member-facing read in the
--    "slower than last week" view; the two raw lenses still show them.
-- 2. **`stats_reset` and `dealloc` travel with every row.** A reset between two
--    samples is visible in the delta rather than silently breaking it.
-- 3. **Ninety days, swept nightly, one expectation.** The window covers a
--    "what happened at 10x" review; a longer trend still belongs in
--    `perf/budget.json`, not in this table.
-- 4. **Service role only.** Query text is normalised and truncated, and no
--    member or anonymous role gets a grant or a policy: this is telemetry.
--
-- Rollback:
--   select cron.unschedule('db-query-samples-snapshot');
--   delete from public.scheduled_job_expectation
--    where jobid = (select jobid from cron.job where jobname = 'db-query-samples-snapshot');
--   drop function if exists public.db_query_cost_delta(text, date, date);
--   drop function if exists public.run_db_query_samples_snapshot();
--   drop function if exists public.snapshot_db_query_samples();
--   drop function if exists public.sweep_db_query_samples();
--   drop function if exists public.db_query_stats_schema();
--   drop table if exists public.db_query_samples;
--   (the samples themselves are not recoverable; that is what a window means)
-- ============================================================

create extension if not exists pg_cron;

-- Hosted Supabase already installs this in `extensions`; a local stack may not.
-- Creating the extension never resets its counters - that is the whole point.
do $do$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_stat_statements')
     and to_regnamespace('extensions') is not null then
    create extension if not exists pg_stat_statements with schema extensions;
  end if;
end;
$do$;

create table if not exists public.db_query_samples (
  id            uuid primary key default gen_random_uuid(),
  -- UTC calendar day the snapshot was taken. Every read and the sweep key on it.
  day           date not null,
  -- 'total' (top by total_exec_time), 'mean' (top by mean_exec_time), 'busy'
  -- (top by mean_exec_time where calls > 100).
  lens          text not null check (lens in ('total', 'mean', 'busy')),
  rank_no       integer not null check (rank_no > 0),
  -- pg_stat_statements' own identity for a normalised query shape.
  queryid       bigint not null,
  -- Whitespace-normalised and capped: enough to name the shape, never a
  -- parameter value (pg_stat_statements already replaces those with $1).
  query         text not null check (length(query) <= 500),
  calls         bigint not null check (calls >= 0),
  total_exec_ms double precision not null check (total_exec_ms >= 0),
  mean_exec_ms  double precision not null check (mean_exec_ms >= 0),
  rows          bigint not null check (rows >= 0),
  -- Captured in the same statement as the top-N read. Null is not allowed:
  -- a sample without its clock cannot take part in a delta.
  stats_reset   timestamptz not null,
  dealloc       bigint not null check (dealloc >= 0),
  recorded_at   timestamptz not null default now(),
  constraint db_query_samples_rank unique (day, lens, rank_no)
);

comment on table public.db_query_samples is
  'One nightly top-N snapshot of pg_stat_statements, in three lenses, with the stats_reset clock and dealloc count of that snapshot (ADR-0235). No user, page or session.';
comment on column public.db_query_samples.day is
  'The UTC calendar day of the snapshot. The delta read and the 90-day sweep both key on it.';
comment on column public.db_query_samples.stats_reset is
  'pg_stat_statements_info.stats_reset at snapshot time. Two samples with different values are not directly comparable.';

-- The delta read joins on query identity and a day, and the sweep deletes the
-- oldest days first. One index on the day key serves both.
create index if not exists idx_db_query_samples_day
  on public.db_query_samples (day, lens, rank_no);
create index if not exists idx_db_query_samples_query
  on public.db_query_samples (queryid, day);

-- ------------------------------------------------------------
-- Who may touch it
--
-- The nightly writer and the delta reader are both server-side `security
-- definer` functions; `npm run perf:cost` reads through PostgREST with the
-- service role. No client role holds a grant, and RLS has no policy.
-- ------------------------------------------------------------

alter table public.db_query_samples enable row level security;

revoke all on public.db_query_samples from public, anon, authenticated;
grant select on public.db_query_samples to service_role;

-- Supabase installs pg_stat_statements in `extensions`; a self-managed or local
-- stack may put it in `public`. Resolve it from pg_extension rather than
-- guessing a schema, and return null when it is not installed at all.
create or replace function public.db_query_stats_schema()
returns text
language plpgsql
stable
security definer
set search_path = 'public'
as $fn$
declare
  candidate text;
begin
  for candidate in
    select n.nspname
      from pg_extension e
      join pg_namespace n on n.oid = e.extnamespace
     where e.extname = 'pg_stat_statements'
  loop
    if to_regclass(format('%I.pg_stat_statements', candidate)) is not null
       and to_regclass(format('%I.pg_stat_statements_info', candidate)) is not null then
      return candidate;
    end if;
  end loop;
  return null;
end;
$fn$;

revoke all on function public.db_query_stats_schema() from public, anon, authenticated;

-- ------------------------------------------------------------
-- Writer: one idempotent batch per day, nightly at 03:35 UTC
-- ------------------------------------------------------------

create or replace function public.snapshot_db_query_samples()
returns integer
language plpgsql
security definer
set search_path = 'public'
as $fn$
declare
  stats_schema text := public.db_query_stats_schema();
  snap_day date := (now() at time zone 'UTC')::date;
  reset_at timestamptz;
  deallocated bigint;
  written integer;
begin
  if stats_schema is null then
    raise notice 'db-query-samples-snapshot: pg_stat_statements is not installed; no sample written';
    return 0;
  end if;

  execute format(
    'select i.stats_reset, i.dealloc from %I.pg_stat_statements_info i limit 1',
    stats_schema
  )
  into reset_at, deallocated;

  if reset_at is null then
    raise notice 'db-query-samples-snapshot: pg_stat_statements_info has no stats_reset; no sample written';
    return 0;
  end if;

  execute format($sql$
    with s as (
      select queryid,
             left(regexp_replace(query, '\s+', ' ', 'g'), 500) as query_text,
             calls, total_exec_time, mean_exec_time, rows
        from %I.pg_stat_statements
       where queryid is not null
    ),
    ranked as (
      select 'total'::text as lens,
             row_number() over (order by total_exec_time desc, queryid) as rank_no,
             s.*
        from s
      union all
      select 'mean'::text,
             row_number() over (order by mean_exec_time desc, queryid),
             s.*
        from s
      union all
      select 'busy'::text,
             row_number() over (order by mean_exec_time desc, queryid),
             s.*
        from s
       where calls > 100
    )
    insert into public.db_query_samples
      (day, lens, rank_no, queryid, query, calls, total_exec_ms, mean_exec_ms,
       rows, stats_reset, dealloc)
    select $1, lens, rank_no::integer, queryid, query_text, calls,
           total_exec_time, mean_exec_time, rows, $2, $3
      from ranked
     where rank_no <= 20
    on conflict (day, lens, rank_no) do update
       set queryid = excluded.queryid,
           query = excluded.query,
           calls = excluded.calls,
           total_exec_ms = excluded.total_exec_ms,
           mean_exec_ms = excluded.mean_exec_ms,
           rows = excluded.rows,
           stats_reset = excluded.stats_reset,
           dealloc = excluded.dealloc,
           recorded_at = now()
  $sql$, stats_schema)
  using snap_day, reset_at, deallocated;

  get diagnostics written = row_count;
  return written;
end;
$fn$;

revoke all on function public.snapshot_db_query_samples() from public, anon, authenticated;

-- ------------------------------------------------------------
-- Reader: "is this shape slower on day B than day A?"
--
-- The result is a delta between two stored samples, never a cumulative row.
-- `reset_between` is true when the stats_reset clock moved or when entries were
-- deallocated, so a caller can refuse the comparison instead of reporting a
-- meaningless number.
-- ------------------------------------------------------------

create or replace function public.db_query_cost_delta(
  p_query text,
  p_day_a date,
  p_day_b date
)
returns table (
  day_a date,
  day_b date,
  lens text,
  queryid bigint,
  query text,
  mean_a_ms double precision,
  mean_b_ms double precision,
  delta_ms double precision,
  calls_a bigint,
  calls_b bigint,
  stats_reset_a timestamptz,
  stats_reset_b timestamptz,
  dealloc_a bigint,
  dealloc_b bigint,
  reset_between boolean
)
language sql
stable
security definer
set search_path = 'public'
as $fn$
  with named as (
    select distinct s.queryid, s.query
      from public.db_query_samples s
     where s.query ilike '%' || p_query || '%'
  ),
  a as (
    select s.*
      from public.db_query_samples s
      join named n using (queryid)
     where s.day = p_day_a
  ),
  b as (
    select s.*
      from public.db_query_samples s
      join named n using (queryid)
     where s.day = p_day_b
  )
  select a.day,
         b.day,
         a.lens,
         a.queryid,
         a.query,
         a.mean_exec_ms,
         b.mean_exec_ms,
         b.mean_exec_ms - a.mean_exec_ms,
         a.calls,
         b.calls,
         a.stats_reset,
         b.stats_reset,
         a.dealloc,
         b.dealloc,
         b.stats_reset <> a.stats_reset or b.dealloc > a.dealloc
    from a
    join b on b.queryid = a.queryid and b.lens = a.lens
   order by a.lens, a.rank_no
$fn$;

revoke all on function public.db_query_cost_delta(text, date, date)
  from public, anon, authenticated;
grant execute on function public.db_query_cost_delta(text, date, date) to service_role;

-- ------------------------------------------------------------
-- Retention: 90 days, in 5,000-row batches, nightly at 03:35 UTC
-- ------------------------------------------------------------

create or replace function public.sweep_db_query_samples()
returns void
language plpgsql
security definer
set search_path = 'public'
as $fn$
declare
  removed integer;
begin
  loop
    with expired as (
      select id
        from public.db_query_samples
       where day < ((now() at time zone 'UTC')::date - interval '90 days')::date
       order by day
       limit 5000
    )
    delete from public.db_query_samples s
     using expired
     where s.id = expired.id;

    get diagnostics removed = row_count;
    exit when removed < 5000;
  end loop;
end;
$fn$;

revoke all on function public.sweep_db_query_samples() from public, anon, authenticated;

-- One job command, one transaction: a snapshot and its own retention sweep.
create or replace function public.run_db_query_samples_snapshot()
returns void
language plpgsql
security definer
set search_path = 'public'
as $fn$
begin
  perform public.snapshot_db_query_samples();
  perform public.sweep_db_query_samples();
end;
$fn$;

revoke all on function public.run_db_query_samples_snapshot()
  from public, anon, authenticated;

do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'db-query-samples-snapshot') then
    perform cron.schedule(
      'db-query-samples-snapshot',
      '35 3 * * *',
      $$select public.run_db_query_samples_snapshot()$$
    );
  end if;
end;
$do$;

-- Every active job owes the health fleet an expectation (#1744).
insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, interval '26 hours', 'observability'
  from cron.job j
 where j.jobname = 'db-query-samples-snapshot'
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;
