-- ============================================================
-- LinkSnap server-owned sync cursor + tombstone retention (#2573)
--
-- The sync snapshot shipped as one unbounded read of every owned `short_links`
-- row, tombstones included. `updated_at` cannot be the cursor: it is the
-- *client's* logical write time for LWW (ADR-0029), so a lagging device clock
-- could write a row "in the past" and skip it forever. `server_updated_at` is a
-- dedicated server clock set by a trigger on insert/update, and the unique
-- `code` is the tie-break for rows stamped in one transaction (a bulk delete).
--
-- The composite index `(user_id, server_updated_at, code)` is the keyset order
-- the sync read walks, so a page does not sort the member's whole set.
--
-- A daily pg_cron job prunes tombstones past the 90-day retention window. A
-- device whose cursor was issued before that window may have missed a pruned
-- tombstone; the server answers `resetRequired` and the client clears its
-- confirmed rows, keeps its queued Outbox intents, and walks the live snapshot
-- again (ADR-0029 convergence without an unbounded tombstone set).
--
-- Rollback:
--   delete from public.scheduled_job_expectation
--    where jobid in (select jobid from cron.job where jobname = 'linksnap-prune-tombstones');
--   select cron.unschedule('linksnap-prune-tombstones');
--   drop function if exists public.prune_linksnap_tombstones();
--   drop trigger if exists trg_short_links_server_updated_at on public.short_links;
--   drop index if exists public.short_links_user_server_updated_at_code_idx;
--   alter table public.short_links drop column if exists server_updated_at;
-- ============================================================

alter table public.short_links
  add column if not exists server_updated_at timestamptz not null default now();

create or replace trigger trg_short_links_server_updated_at
  before insert or update on public.short_links
  for each row execute function public.touch_server_updated_at();

create index if not exists short_links_user_server_updated_at_code_idx
  on public.short_links (user_id, server_updated_at, code);

-- Retention: prune tombstones past the window so the sync set stops growing.
-- The server clock is the retention clock too: a client's deleted_at can be
-- backdated, while server_updated_at is the trigger's own time.
create or replace function public.prune_linksnap_tombstones()
returns void
language plpgsql
security definer
set search_path = 'public'
as $fn$
begin
  delete from public.short_links
    where deleted_at is not null
      and server_updated_at < now() - interval '90 days';
end;
$fn$;

revoke execute on function public.prune_linksnap_tombstones()
  from public, anon, authenticated;

do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'linksnap-prune-tombstones') then
    perform cron.schedule(
      'linksnap-prune-tombstones',
      '35 3 * * *',
      $$select public.prune_linksnap_tombstones()$$
    );
  end if;
end;
$do$;

-- Every active job owes the health fleet an expectation (#1744); a sweep that
-- arrives without one is reported as a gap by /api/cron/job-health.
insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, interval '26 hours', 'linksnap'
  from cron.job j
 where j.jobname = 'linksnap-prune-tombstones'
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;
