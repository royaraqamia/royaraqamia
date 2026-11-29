-- ============================================================
-- origin_samples: the origin's own half of the 10x question (#2036, #1885)
--
-- ADR-0226 made `metrics.sh` read request rate and latency out of Caddy's
-- access log, and `origin-metrics.yml` prints them into a workflow summary.
-- A summary is a rolling window with no history, so it cannot answer "what was
-- p95 last week". ADR-0228 left the origin row explicitly unwired.
--
-- This is that row, as a sibling of `db_query_samples` rather than a fourth
-- `perf_samples` kind: the origin has no platform, its numbers are per window
-- rather than per beacon, and both halves of the cost review now share the
-- same day key, the same 90-day retention, the same nightly fleet expectation
-- and the same reader (`npm run perf:cost`, ADR-0235).
--
-- Rollback:
--   select cron.unschedule('origin-samples-sweep');
--   delete from public.scheduled_job_expectation
--    where jobid = (select jobid from cron.job where jobname = 'origin-samples-sweep');
--   drop function if exists public.sweep_origin_samples();
--   drop table if exists public.origin_samples;
--   (the samples themselves are not recoverable)
-- ============================================================

create extension if not exists pg_cron;

create table if not exists public.origin_samples (
  id            uuid primary key default gen_random_uuid(),
  day           date not null,
  -- The window `metrics.sh` measured: docker logs --since 1h by default. Two
  -- samples of different windows in one day are distinct observations.
  window_seconds integer not null check (window_seconds > 0),
  -- The UTC hour the read ran in. `origin-metrics.yml` reads hourly, so the day,
  -- the window and the hour together are one observation; a re-run of the same
  -- hour replaces it rather than colliding with it.
  hour integer not null default extract(hour from (now() at time zone 'UTC'))::integer
    check (hour between 0 and 23),
  requests      bigint not null check (requests >= 0),
  rps           numeric(10, 2) not null check (rps >= 0),
  p50_ms        numeric(10, 1) not null check (p50_ms >= 0),
  p95_ms        numeric(10, 1) not null check (p95_ms >= 0),
  errors_5xx    bigint not null check (errors_5xx >= 0),
  -- Host memory used at read time, from `free -m`; null on a host that did not
  -- report it. A rate and a latency without memory cannot explain a slow week.
  memory_mb     integer check (memory_mb >= 0),
  recorded_at   timestamptz not null default now(),
  constraint origin_samples_interval unique (day, window_seconds, hour)
);

comment on table public.origin_samples is
  'One hourly request-rate, latency and memory sample of the self-managed origin, kept 90 days (ADR-0226, ADR-0235). No path, visitor or user.';
comment on column public.origin_samples.window_seconds is
  'The length of the access-log window this sample was read from, in seconds.';
comment on column public.origin_samples.hour is
  'The UTC hour the workflow read the window in. One observation per day, window and hour.';

create index if not exists idx_origin_samples_day
  on public.origin_samples (day);

alter table public.origin_samples enable row level security;

-- The workflow writes through PostgREST with the service role; the reader does
-- the same. No client role has a grant and there is no policy.
revoke all on public.origin_samples from public, anon, authenticated;
grant select, insert on public.origin_samples to service_role;

-- ------------------------------------------------------------
-- Retention: 90 days, in 5,000-row batches, nightly at 03:45 UTC
-- ------------------------------------------------------------

create or replace function public.sweep_origin_samples()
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
        from public.origin_samples
       where day < ((now() at time zone 'UTC')::date - interval '90 days')::date
       order by day
       limit 5000
    )
    delete from public.origin_samples s
     using expired
     where s.id = expired.id;

    get diagnostics removed = row_count;
    exit when removed < 5000;
  end loop;
end;
$fn$;

revoke all on function public.sweep_origin_samples() from public, anon, authenticated;

do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'origin-samples-sweep') then
    perform cron.schedule(
      'origin-samples-sweep',
      '45 3 * * *',
      $$select public.sweep_origin_samples()$$
    );
  end if;
end;
$do$;

insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, interval '26 hours', 'observability'
  from cron.job j
 where j.jobname = 'origin-samples-sweep'
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;
