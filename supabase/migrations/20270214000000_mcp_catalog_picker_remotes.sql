-- ============================================================
-- The picker keeps the remotes, not the registry's document (#2196)
--
-- Measured 2026-12-06: `mcp_catalog_server_raw` was 69 MB of the 214 MB
-- database, written again by every sync and read by one dialog. The dialog asks
-- exactly one question of it — which `remotes[]` the server published — and the
-- 1.2 KB document around that answer was never read by anything else
-- (`getCatalogRaw` had one caller, `adminRemoteOptions`).
--
-- So the projection keeps the answer: `remotes` is that `remotes[]` array, url
-- and type, and the side table goes. The member store never selected it and the
-- admin list still does not, so a list read is unchanged; the picker now reads
-- one column of a row it already knows.
--
-- The same pass stops using a per-row watermark. The projection is only written
-- when its content changes (the repository diffs it), so `fetched_at` no longer
-- marks "seen this pass". The names a full pass reads go to
-- `mcp_catalog_sync_seen` instead — 32 bytes a row rather than the 1.5 KB
-- projection — and a completed pass marks the rows that are not in it deleted.
--
-- `deleted_at` gives the new retention rule a clock: a row the registry retired
-- and nobody ever published is deleted after 30 days instead of staying
-- `status = 'deleted'` forever. Verified, featured, blocked or referenced rows
-- are never swept.
--
-- Why this file needs a human: it drops a table. The unattended apply gate is
-- meant to refuse that (docs/supabase.md), so a person reads this file and
-- applies it with `supabase db push`. `analyze` is included; a `vacuum (full)`
-- of `mcp_catalog_servers` is a separate statement for the same reason as
-- `20261221000000_mcp_catalog_read_indices.sql` and can be run after the push.
--
-- Rollback:
--   create table public.mcp_catalog_server_raw (registry_name text primary key
--     references public.mcp_catalog_servers (registry_name) on delete cascade,
--     raw jsonb);
--   insert into public.mcp_catalog_server_raw (registry_name, raw)
--     select registry_name, jsonb_build_object('server',
--       jsonb_build_object('remotes', remotes))
--     from public.mcp_catalog_servers;
--   drop function if exists public.mcp_catalog_sweep_retired(integer);
--   drop function if exists public.mcp_catalog_retire_unseen();
--   drop table if exists public.mcp_catalog_sync_seen;
--   alter table public.mcp_catalog_servers drop column if exists deleted_at;
--   alter table public.mcp_catalog_servers drop column if exists remotes;
-- The dropped documents themselves are not recoverable from here; the next
-- full pass refills them (and the picker only ever needed `remotes`).
-- ============================================================

-- ------------------------------------------------------------
-- What the picker draws, beside the row it draws for
-- ------------------------------------------------------------

alter table public.mcp_catalog_servers
  add column if not exists remotes jsonb not null default '[]'::jsonb,
  add column if not exists deleted_at timestamptz;

comment on column public.mcp_catalog_servers.remotes is
  'The registry''s remotes[] as the Admin Console picker draws it: [{type, url}]. The projection keeps the picker''s answer; the 1.2 KB document around it lived in mcp_catalog_server_raw (#2196).';

comment on column public.mcp_catalog_servers.deleted_at is
  'When the row was marked deleted. The retention sweep deletes an unpublished row 30 days after this; null on a live row.';

-- A row that is not an array is not a picker list. The service still validates
-- each entry, because a registry is a stranger's input.
alter table public.mcp_catalog_servers
  drop constraint if exists mcp_catalog_servers_remotes_array_check;
alter table public.mcp_catalog_servers
  add constraint mcp_catalog_servers_remotes_array_check
  check (jsonb_typeof(remotes) = 'array');

-- The only thing the old table was read for, carried over before it goes.
-- `jsonb_typeof` filters a row whose document never had remotes.
update public.mcp_catalog_servers s
set remotes = r.raw #> '{server,remotes}'
from public.mcp_catalog_server_raw r
where r.registry_name = s.registry_name
  and jsonb_typeof(r.raw #> '{server,remotes}') = 'array';

-- Rows retired before this file have no clock of their own. Their last write is
-- the closest honest estimate, and the retention window starts from it.
update public.mcp_catalog_servers
set deleted_at = coalesce(fetched_at, now())
where status = 'deleted'
  and deleted_at is null;

-- ------------------------------------------------------------
-- The names a full pass read, so a completed pass can retire the rest
-- ------------------------------------------------------------

create table if not exists public.mcp_catalog_sync_seen (
  registry_name text primary key,
  seen_at timestamptz not null default now()
);

comment on table public.mcp_catalog_sync_seen is
  'The registry names the pass in flight has read. A completed pass marks every catalogue row not named here deleted. Cleared when a new pass starts.';

alter table public.mcp_catalog_sync_seen enable row level security;

revoke all on public.mcp_catalog_sync_seen from anon, authenticated;
grant all on public.mcp_catalog_sync_seen to service_role;

create policy "mcp_catalog_sync_seen_service_role"
  on public.mcp_catalog_sync_seen
  for all
  to service_role
  using (true)
  with check (true);

-- ------------------------------------------------------------
-- Retire the unseen, then forget an unpublished row after a month
-- ------------------------------------------------------------

-- One statement, because the comparison is a set difference over tens of
-- thousands of names and doing it a page at a time from the client is the cost
-- this change removes. Only a completed pass calls it.
create or replace function public.mcp_catalog_retire_unseen()
returns integer
language sql
as $$
  with retired as (
    update public.mcp_catalog_servers s
       set status = 'deleted',
           deleted_at = now()
     where s.status <> 'deleted'
       and not exists (
         select 1
         from public.mcp_catalog_sync_seen seen
         where seen.registry_name = s.registry_name
       )
    returning 1
  )
  select count(*)::integer from retired;
$$;

revoke all on function public.mcp_catalog_retire_unseen() from public, anon, authenticated;
grant execute on function public.mcp_catalog_retire_unseen() to service_role;

-- A retired row nobody ever published is bytes the store will never draw. One a
-- member connected to, one an admin vouched for, one the store ranked, one taken
-- down, or one with a verification event in the log is not this sweep's.
create or replace function public.mcp_catalog_sweep_retired(p_retain_days integer default 30)
returns integer
language sql
as $$
  with gone as (
    delete from public.mcp_catalog_servers s
     where s.status = 'deleted'
       and s.deleted_at is not null
       and s.deleted_at < now() - make_interval(days => p_retain_days)
       and s.verified_at is null
       and s.featured_rank is null
       and s.blocked_at is null
       and not exists (
         select 1
         from public.mcp_connections c
         where c.registry_name = s.registry_name
       )
       and not exists (
         select 1
         from public.mcp_catalog_verification_events e
         where e.registry_name = s.registry_name
       )
    returning 1
  )
  select count(*)::integer from gone;
$$;

revoke all on function public.mcp_catalog_sweep_retired(integer) from public, anon, authenticated;
grant execute on function public.mcp_catalog_sweep_retired(integer) to service_role;

-- ------------------------------------------------------------
-- The document is no longer stored
-- ------------------------------------------------------------

drop table if exists public.mcp_catalog_server_raw;

analyze public.mcp_catalog_servers;
