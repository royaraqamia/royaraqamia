-- ============================================================
-- BlogPress/Community server-owned sync cursor + tombstone retention (#2630)
--
-- The community sync pull shipped as one unbounded read of every `posts` row
-- the author owned, tombstones and full Markdown bodies included. `updated_at`
-- cannot be the cursor: it is the *client's* logical write time for LWW
-- (ADR-0029), so a lagging device clock could write a row "in the past" and
-- skip it forever. `server_updated_at` is a dedicated server clock set by the
-- existing `touch_server_updated_at()` trigger on insert/update, and the row
-- `id` is the tie-break for rows stamped in one transaction (a bulk write).
--
-- The composite index `(author_id, server_updated_at, id)` is the keyset order
-- the sync read walks, so a page does not scan or sort the author's whole set.
--
-- A daily pg_cron job prunes tombstones past the 90-day retention window. A
-- device whose cursor was issued before that window may have missed a pruned
-- tombstone; the server answers `resetRequired` and the client clears its
-- confirmed rows, keeps its queued Outbox intents, and walks the live snapshot
-- again (ADR-0029 convergence without an unbounded tombstone set).
--
-- The content ceiling matches `POST_BODY_MAX` in
-- `shared/contracts/community-constants.ts`: one bounded page of rows cannot
-- carry hundreds of MiB of Markdown.
--
-- Rollback:
--   delete from public.scheduled_job_expectation
--    where jobid in (select jobid from cron.job where jobname = 'blogpress-prune-tombstones');
--   select cron.unschedule('blogpress-prune-tombstones');
--   drop function if exists public.prune_blogpress_tombstones();
--   alter table public.posts drop constraint if exists posts_content_max_length;
--   drop trigger if exists trg_posts_server_updated_at on public.posts;
--   drop index if exists public.posts_author_server_updated_at_id_idx;
--   alter table public.posts drop column if exists server_updated_at;
-- ============================================================

alter table public.posts
  add column if not exists server_updated_at timestamptz not null default now();

create or replace trigger trg_posts_server_updated_at
  before insert or update on public.posts
  for each row execute function public.touch_server_updated_at();

create index if not exists posts_author_server_updated_at_id_idx
  on public.posts (author_id, server_updated_at, id);

do $do$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'posts_content_max_length'
       and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts
      add constraint posts_content_max_length
      check (content is null or char_length(content) <= 65536);
  end if;
end;
$do$;

-- Retention: prune tombstones past the window so the sync set stops growing.
-- The server clock is the retention clock too: a client's deleted_at can be
-- backdated, while server_updated_at is the trigger's own time.
create or replace function public.prune_blogpress_tombstones()
returns void
language plpgsql
security definer
set search_path = 'public'
as $fn$
begin
  delete from public.posts
    where deleted_at is not null
      and server_updated_at < now() - interval '90 days';
end;
$fn$;

revoke execute on function public.prune_blogpress_tombstones()
  from public, anon, authenticated;

do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'blogpress-prune-tombstones') then
    perform cron.schedule(
      'blogpress-prune-tombstones',
      '15 4 * * *',
      $$select public.prune_blogpress_tombstones()$$
    );
  end if;
end;
$do$;

-- Every active job owes the health fleet an expectation (#1744); a sweep that
-- arrives without one is reported as a gap by /api/cron/job-health.
insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, interval '26 hours', 'blogpress'
  from cron.job j
 where j.jobname = 'blogpress-prune-tombstones'
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;
