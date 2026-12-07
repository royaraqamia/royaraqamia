-- ============================================================
-- The database cost series: counters, not a ranked lens (#2192)
--
-- `db_query_samples` stored the answer (top 20 per lens, ordered by lifetime
-- totals) instead of the data the answer is computed from. Every failure the
-- 2026-12-06 audit measured follows from that: five of twenty slots were
-- shapes that had not executed since the counter's clock started, a shape's
-- lifetime price of admission had risen to ~155 s, and a shape that entered
-- the lens late had no day-A row for the reader's inner join to keep.
--
-- This migration replaces the snapshot with the counter series:
--
-- 1. **`db_query_shapes`** — one row per query shape ever seen (the text,
--    normalised and capped, is stored once rather than ninety times).
-- 2. **`db_query_snapshot_days`** — the day key and its two clocks
--    (`stats_reset`, `dealloc`), once per day instead of once per row.
-- 3. **`db_query_counters`** — every shape's cumulative counters on that day,
--    split by the role that executed it. The window between two days is the
--    difference of two rows: no membership, no join that can drop a shape, no
--    admission price. A shape absent on day A is genuinely new, because the
--    series now stores every shape, not a sample of twenty.
--
-- Four lenses are derived by the reader instead of stored:
--   total  — database time spent in the window, every role;
--   mean   — window time per call, every role (one-off DDL appears here by
--            design; it is what the lens is for);
--   busy   — the same, for shapes with more than 100 calls in the window;
--   app    — only `anon`, `authenticated` and `service_role`, which keeps
--            realtime, auth and cron internals out of the member-facing view.
--
-- The retired lens table is left untouched and stops being written; its last
-- eight days are not a window (they sample twenty shapes), so no backfill is
-- possible or attempted. It keeps its 90-day sweep and expires on its own.
--
-- Rollback (the old reader and writer are defined in 20270130000000):
--   drop function if exists public.db_query_cost_delta(text, date, date);
--   -- re-run 20270130000000 to restore the lens writer and reader, then
--   drop table if exists public.db_query_counters;
--   drop table if exists public.db_query_snapshot_days;
--   drop table if exists public.db_query_shapes;
-- ============================================================

-- ------------------------------------------------------------
-- The series
-- ------------------------------------------------------------

create table if not exists public.db_query_shapes (
  -- pg_stat_statements' own identity for a normalised query shape.
  queryid     bigint primary key,
  -- Whitespace-normalised and capped: enough to name the shape, never a
  -- parameter value (the extension replaces those with $1).
  query       text not null check (length(query) <= 500),
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

create table if not exists public.db_query_snapshot_days (
  -- UTC calendar day of the snapshot. The window read and the sweep key on it.
  day         date primary key,
  -- pg_stat_statements_info at snapshot time. Two days with different values
  -- are not the same counter, and the reader refuses that window.
  stats_reset timestamptz not null,
  dealloc     bigint not null check (dealloc >= 0),
  shapes      integer not null default 0 check (shapes >= 0),
  recorded_at timestamptz not null default now()
);

create table if not exists public.db_query_counters (
  day            date not null
                 references public.db_query_snapshot_days(day) on delete cascade,
  queryid        bigint not null
                 references public.db_query_shapes(queryid) on delete cascade,
  -- The role that executed the shape (`pg_stat_statements.userid`). Splitting
  -- on it is what lets the `app` lens exclude platform plumbing.
  role_name      text not null,
  calls          bigint not null check (calls >= 0),
  rows           bigint not null check (rows >= 0),
  total_exec_ms  double precision not null check (total_exec_ms >= 0),
  mean_exec_ms   double precision not null check (mean_exec_ms >= 0),
  shared_blks_hit  bigint not null default 0 check (shared_blks_hit >= 0),
  shared_blks_read bigint not null default 0 check (shared_blks_read >= 0),
  -- The second axis: the busiest shape on this instance writes WAL, and time
  -- alone makes that cost look like a member read.
  wal_bytes      numeric not null default 0 check (wal_bytes >= 0),
  primary key (day, queryid, role_name)
);

comment on table public.db_query_shapes is
  'One row per normalised query shape ever sampled (ADR-0235, #2192). Text only, no parameters.';
comment on table public.db_query_snapshot_days is
  'The nightly snapshot key and its clock: stats_reset and dealloc as pg_stat_statements reported them (ADR-0235).';
comment on table public.db_query_counters is
  'Cumulative pg_stat_statements counters per shape and role, one row per shape per day. The window is the difference of two days (#2192).';
comment on table public.db_query_samples is
  'Retired lens snapshot (#2036): top 20 by lifetime totals, frozen when #2192 landed. Kept for its 90-day window, then swept. Use db_query_counters.';

-- The reader scans one day's counters and joins the previous day by identity.
-- The primary key covers the day scan; the queryid index covers history.
create index if not exists idx_db_query_counters_query
  on public.db_query_counters (queryid, day);

-- ------------------------------------------------------------
-- Who may touch it
--
-- The nightly writer and the window reader are security definer functions;
-- `npm run perf:cost` reads through PostgREST with the service role. No client
-- role holds a grant, and RLS has no policy.
-- ------------------------------------------------------------

alter table public.db_query_shapes enable row level security;
alter table public.db_query_snapshot_days enable row level security;
alter table public.db_query_counters enable row level security;

revoke all on public.db_query_shapes from public, anon, authenticated;
revoke all on public.db_query_snapshot_days from public, anon, authenticated;
revoke all on public.db_query_counters from public, anon, authenticated;

grant select on public.db_query_shapes to service_role;
grant select on public.db_query_snapshot_days to service_role;
grant select on public.db_query_counters to service_role;

-- ------------------------------------------------------------
-- Writer: one idempotent batch per day, nightly at 03:35 UTC
--
-- The name is kept because the cron job and its expectation are keyed on it.
-- It no longer writes a lens: it writes the day's header, upserts the shapes it
-- saw, and replaces the day's counters. A re-run is safe: the day's rows are
-- deleted and rewritten inside the function's transaction.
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

  -- A re-run replaces the day rather than adding to it, so exactly one row per
  -- shape and role survives.
  delete from public.db_query_counters where day = snap_day;

  insert into public.db_query_snapshot_days as d (day, stats_reset, dealloc, shapes)
  values (snap_day, reset_at, deallocated, 0)
  on conflict (day) do update
     set stats_reset = excluded.stats_reset,
         dealloc = excluded.dealloc,
         shapes = 0,
         recorded_at = now();

  -- One statement for the whole snapshot. The dimension is upserted from the
  -- same rows the counters are aggregated from, so a shape that appears between
  -- two statements - a concurrent session, or this function's own statement
  -- when pg_stat_statements tracks nested queries - cannot break the reference.
  execute format($sql$
    with source as (
      select p.queryid,
             coalesce(r.rolname, 'unknown') as role_name,
             p.calls, p.rows, p.total_exec_time,
             p.shared_blks_hit, p.shared_blks_read, p.wal_bytes,
             left(regexp_replace(p.query, '\s+', ' ', 'g'), 500) as query_text
        from %I.pg_stat_statements p
        left join pg_roles r on r.oid = p.userid
       where p.queryid is not null
    ),
    shapes as (
      -- The busiest spelling wins when an id is seen twice (the id is a hash of
      -- the text, so a second spelling means the extension's normalisation
      -- changed, not the query).
      insert into public.db_query_shapes (queryid, query, first_seen, last_seen)
      select distinct on (s.queryid) s.queryid, s.query_text, now(), now()
        from source s
       order by s.queryid, s.calls desc
      on conflict (queryid) do update
         set query = excluded.query,
             last_seen = now()
      returning queryid
    )
    insert into public.db_query_counters
      (day, queryid, role_name, calls, rows, total_exec_ms, mean_exec_ms,
       shared_blks_hit, shared_blks_read, wal_bytes)
    select $1,
           c.queryid,
           c.role_name,
           sum(c.calls)::bigint,
           sum(c.rows)::bigint,
           sum(c.total_exec_time),
           case when sum(c.calls) > 0
                then sum(c.total_exec_time) / sum(c.calls)
                else 0
           end,
           sum(c.shared_blks_hit)::bigint,
           sum(c.shared_blks_read)::bigint,
           sum(c.wal_bytes)
      from source c
     group by c.queryid, c.role_name
    on conflict (day, queryid, role_name) do update
       set calls = excluded.calls,
           rows = excluded.rows,
           total_exec_ms = excluded.total_exec_ms,
           mean_exec_ms = excluded.mean_exec_ms,
           shared_blks_hit = excluded.shared_blks_hit,
           shared_blks_read = excluded.shared_blks_read,
           wal_bytes = excluded.wal_bytes
  $sql$, stats_schema)
  using snap_day;

  get diagnostics written = row_count;

  update public.db_query_snapshot_days d
     set shapes = (
           select count(distinct c.queryid)::integer
             from public.db_query_counters c
            where c.day = snap_day
         ),
         recorded_at = now()
   where d.day = snap_day;

  return written;
end;
$fn$;

revoke all on function public.snapshot_db_query_samples() from public, anon, authenticated;

-- ------------------------------------------------------------
-- Reader: "what did the window cost, and is this shape new?"
--
-- The window between two stored days is the difference of their counters for
-- every shape. `is_new` is the absence of a day-A row, not a membership
-- accident: a shape is reported on the night it first runs. `delta_ms` is null
-- for a new shape (there is no earlier mean to subtract), and `reset_between`
-- is a property of the day pair: a moved clock, a grown dealloc, or a missing
-- header means the two counters are not the same counter.
-- ------------------------------------------------------------

drop function if exists public.db_query_cost_delta(text, date, date);

create function public.db_query_cost_delta(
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
  calls_a bigint,
  calls_b bigint,
  window_calls bigint,
  mean_a_ms double precision,
  mean_b_ms double precision,
  window_mean_ms double precision,
  window_total_ms double precision,
  delta_ms double precision,
  is_new boolean,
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
  with clock as (
    select
      (select d.stats_reset from public.db_query_snapshot_days d where d.day = p_day_a) as reset_a,
      (select d.stats_reset from public.db_query_snapshot_days d where d.day = p_day_b) as reset_b,
      (select d.dealloc from public.db_query_snapshot_days d where d.day = p_day_a) as dealloc_a,
      (select d.dealloc from public.db_query_snapshot_days d where d.day = p_day_b) as dealloc_b
  ),
  a as (
    select c.queryid, c.role_name, c.calls, c.total_exec_ms
      from public.db_query_counters c
     where c.day = p_day_a
  ),
  b as (
    select c.queryid, c.role_name, c.calls, c.total_exec_ms
      from public.db_query_counters c
     where c.day = p_day_b
  ),
  -- The window per shape and role. A shape that ran under a different role
  -- than yesterday is still the same shape to the reader.
  per_role as (
    select b.queryid,
           b.role_name,
           coalesce(a.calls, 0) as calls_a,
           b.calls as calls_b,
           b.calls - coalesce(a.calls, 0) as window_calls,
           coalesce(a.total_exec_ms, 0) as total_a,
           b.total_exec_ms as total_b,
           b.total_exec_ms - coalesce(a.total_exec_ms, 0) as window_total
      from b
      left join a on a.queryid = b.queryid and a.role_name = b.role_name
  ),
  old_ids as (select distinct queryid from a),
  old_app_ids as (
    select distinct c.queryid
      from public.db_query_counters c
     where c.day = p_day_a
       and c.role_name in ('anon', 'authenticated', 'service_role')
  ),
  -- Every role: the whole database.
  rolled as (
    select p.queryid,
           sum(p.calls_a)::bigint as calls_a,
           sum(p.calls_b)::bigint as calls_b,
           sum(p.window_calls)::bigint as window_calls,
           sum(p.total_a) as total_a,
           sum(p.total_b) as total_b,
           sum(p.window_total) as window_total
      from per_role p
     group by p.queryid
  ),
  -- Application roles only: what a member's request cost.
  rolled_app as (
    select p.queryid,
           sum(p.calls_a)::bigint as calls_a,
           sum(p.calls_b)::bigint as calls_b,
           sum(p.window_calls)::bigint as window_calls,
           sum(p.total_a) as total_a,
           sum(p.total_b) as total_b,
           sum(p.window_total) as window_total
      from per_role p
     where p.role_name in ('anon', 'authenticated', 'service_role')
     group by p.queryid
  ),
  flagged as (
    select r.*, (o.queryid is null) as is_new
      from rolled r
      left join old_ids o using (queryid)
  ),
  flagged_app as (
    select r.*, (o.queryid is null) as is_new
      from rolled_app r
      left join old_app_ids o using (queryid)
  ),
  -- Four lenses, all ranked on the window and none on a lifetime total. A shape
  -- that did not run has a window of zero and cannot hold a slot.
  lensed as (
    select 'total'::text as lens,
           row_number() over (order by f.window_total desc, f.queryid) as rank_no,
           f.*
      from flagged f
     where f.window_calls > 0
    union all
    select 'mean',
           row_number() over (
             order by (f.window_total / nullif(f.window_calls, 0)) desc nulls last, f.queryid
           ),
           f.*
      from flagged f
     where f.window_calls > 0
    union all
    select 'busy',
           row_number() over (
             order by (f.window_total / nullif(f.window_calls, 0)) desc nulls last, f.queryid
           ),
           f.*
      from flagged f
     where f.window_calls > 100
    union all
    select 'app',
           row_number() over (order by f.window_total desc, f.queryid),
           f.*
      from flagged_app f
     where f.window_calls > 0
  )
  select p_day_a,
         p_day_b,
         l.lens,
         l.queryid,
         sh.query,
         l.calls_a,
         l.calls_b,
         l.window_calls,
         case when l.calls_a > 0 then l.total_a / l.calls_a else 0 end,
         case when l.calls_b > 0 then l.total_b / l.calls_b else 0 end,
         case when l.window_calls > 0 then l.window_total / l.window_calls else 0 end,
         l.window_total,
         case
           when l.is_new then null
           else case when l.calls_b > 0 then l.total_b / l.calls_b else 0 end
              - case when l.calls_a > 0 then l.total_a / l.calls_a else 0 end
         end,
         l.is_new,
         k.reset_a, k.reset_b, k.dealloc_a, k.dealloc_b,
         case
           when k.reset_a is null or k.reset_b is null then true
           else k.reset_a <> k.reset_b or k.dealloc_b > k.dealloc_a
         end
    from lensed l
    join public.db_query_shapes sh on sh.queryid = l.queryid
    cross join clock k
   where case
           when p_query is null or p_query = '' then l.rank_no <= 20
           else sh.query ilike '%' || p_query || '%'
         end
   order by l.lens, l.rank_no
   limit 200
$fn$;

revoke all on function public.db_query_cost_delta(text, date, date)
  from public, anon, authenticated;
grant execute on function public.db_query_cost_delta(text, date, date) to service_role;

-- ------------------------------------------------------------
-- Retention: 90 days, in batches, nightly at 03:35 UTC
--
-- Deleting a day header cascades its counters. The retired lens table is swept
-- on the same schedule until its own window empties.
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

  loop
    with expired as (
      select d.day
        from public.db_query_snapshot_days d
       where d.day < ((now() at time zone 'UTC')::date - interval '90 days')::date
       order by d.day
       limit 30
    )
    delete from public.db_query_snapshot_days d
     using expired
     where d.day = expired.day;

    get diagnostics removed = row_count;
    exit when removed < 30;
  end loop;
end;
$fn$;

revoke all on function public.sweep_db_query_samples() from public, anon, authenticated;
