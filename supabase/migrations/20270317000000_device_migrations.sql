-- ============================================================
-- The device's data crossing the origin change (#2514, ADR-0283)
--
-- The Local Store is `<product>__<identity>` in IndexedDB, and IndexedDB is
-- origin-scoped. The shell loads `royaraqamia.com` (ADR-0036); the bundle loads
-- `https://localhost` (ADR-0281). On the update, a signed-in member's rows come
-- back from the server (the store is a mirror), but the outbox that had not
-- drained, a guest's rows and the local-only composer drafts do not exist
-- anywhere else.
--
-- The old origin's page reads only what the server cannot reconstruct and
-- uploads it here; the bundle pulls it back in phase 10. This table holds the
-- upload until that pull, or until thirty days pass.
--
-- Rules the schema enforces:
--
--   * **One row per migration id.** The id is generated and kept on the device,
--     so a retry keeps the first row and its expiry instead of resetting the
--     clock (the route upserts with `ignoreDuplicates`).
--   * **An identity is recorded, not trusted.** `proven` is true only when the
--     session cookie on the old origin named the same account; the pull refuses
--     an unproven `user:` row until a sign-in proves it. A guest row carries no
--     account at all and is claimed at the first sign-in.
--   * **Service role only.** RLS is on and no policy exists, because the page
--     never reads another device's upload: the pull's identity check lives in
--     the server, not in a policy a client could satisfy.
--
-- Rollback:
--   do $$ begin
--     if exists (select 1 from cron.job where jobname = 'device-migrations-prune') then
--       perform cron.unschedule('device-migrations-prune');
--     end if;
--   end $$;
--   drop function if exists public.prune_device_migrations();
--   drop table if exists public.device_migrations;
-- ============================================================

create table if not exists public.device_migrations (
  id uuid primary key,
  -- `guest`, or `user:<uuid>`. The store's own naming, so the puller opens the
  -- database the page uploaded without translating it.
  identity text not null,
  constraint device_migrations_identity
    check (identity = 'guest' or identity ~ '^user:[0-9a-f-]{36}$'),
  -- The account the session proved, when it did; never inferred from `identity`.
  user_id uuid references auth.users (id) on delete set null,
  proven boolean not null default false,
  -- The uploaded envelope (`shared/contracts/device-migration.ts`): databases,
  -- stores and records, and nothing the page did not read from the device.
  payload jsonb not null,
  bytes integer not null check (bytes > 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  -- Phase 10: the bundle restored it, then the old origin deleted its copy.
  consumed_at timestamptz,
  confirmed_at timestamptz
);

comment on table public.device_migrations is
  'One device''s Local Store, outbox and drafts uploaded from the old origin before the bundle switches to https://localhost (#2514, ADR-0283). Service-role only; pruned after 30 days or once the pull confirms.';

-- The prune's range, and the pull's own lookup is the primary key.
create index if not exists device_migrations_expires_at_idx
  on public.device_migrations (expires_at);

alter table public.device_migrations enable row level security;

-- No policy: a client role must never reach this table. The service role
-- bypasses RLS but not privileges, so it keeps its own grant (the platform's
-- default grants ended 2026-10-30).
revoke all on public.device_migrations from anon, authenticated;
grant select, insert, update, delete on public.device_migrations to service_role;

-- ============================================================
-- The sweep
-- ============================================================

-- Expired rows and rows the pull has already confirmed are both dead: the old
-- origin keeps its copy until the confirmation, so a confirmed row has nothing
-- left to protect. One statement, so a concurrent pull cannot be pruned between
-- a read and a delete.
create or replace function public.prune_device_migrations()
returns integer
language sql
security definer
set search_path = 'public'
as $$
  with deleted as (
    delete from public.device_migrations
     where expires_at < now() or confirmed_at is not null
    returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke all on function public.prune_device_migrations() from public, anon, authenticated;
grant execute on function public.prune_device_migrations() to service_role;

do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'device-migrations-prune') then
    perform cron.schedule(
      'device-migrations-prune',
      '40 3 * * *',
      $$select public.prune_device_migrations()$$
    );
  end if;
end;
$do$;

do $do$
begin
  if to_regclass('public.scheduled_job_expectation') is not null then
    insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
    select j.jobid, interval '25 hours', 'platform'
      from cron.job j
     where j.jobname = 'device-migrations-prune'
    on conflict (jobid) do update
      set expected_interval = excluded.expected_interval,
          owner = excluded.owner;
  end if;
end;
$do$;
