-- ============================================================
-- The MCP catalogue probe queue (#2704)
--
-- The catalogue agent walked a stateless `ORDER BY ... LIMIT 20` page once a
-- day: 20 probes against ~960 new mirror rows a day, a seven-day skip window
-- that put failed rows back at the head, and no measurement of the backlog.
-- This migration makes the probe a durable queue owned by the database:
--
--   * `mcp_catalog_probe_queue` — one row per active catalogue row, with a
--     lease (`lease_token`, `lease_expires_at`), attempt count and an explicit
--     `next_probe_at`. A claim locks rows with `for update skip locked`, so two
--     runs never take the same page and a finished page advances state.
--   * `claim_mcp_catalog_probe_batch` — leases up to 2,000 due rows and returns
--     the candidate columns the runner measures. This is the deterministic
--     batch path, independent of the model's 20-row candidate cap.
--   * `settle_mcp_catalog_probe_batch` — records a page's probe outcomes under
--     the lease it was claimed with, writes the measured verdict to the mirror
--     and records a skip event for rows that cannot publish. `ready` rows are
--     the probed-and-connectable supply the model step reads; `waiting` rows
--     are scheduled by `next_probe_at`, never by re-walking the table head.
--   * `mcp_catalog_probe_queue_metrics` — the observable invariant: backlog,
--     oldest-eligible age, arrivals/day, drain/day, store-visible rows and the
--     unverified backlog, plus a seven-day trend in the daily snapshot table.
--   * a trigger enqueues new active mirror rows as the sync inserts them, and
--     the backfill seeds the existing mirror using its `fetched_at` as the
--     arrival proxy so the first week's arrival rate is not the whole mirror.
--
-- Rollback:
--   select cron.unschedule('mcp-catalog-probe-queue-metrics');
--   delete from public.scheduled_job_expectation
--    where jobid in (select jobid from cron.job where jobname = 'mcp-catalog-probe-queue-metrics');
--   drop trigger if exists mcp_catalog_probe_enqueue on public.mcp_catalog_servers;
--   drop function if exists private.mcp_catalog_probe_enqueue();
--   revoke all on function public.settle_mcp_catalog_probe_batch(jsonb) from service_role;
--   drop function if exists public.settle_mcp_catalog_probe_batch(jsonb);
--   revoke all on function public.claim_mcp_catalog_probe_batch(integer, integer) from service_role;
--   drop function if exists public.claim_mcp_catalog_probe_batch(integer, integer);
--   revoke all on function public.list_mcp_catalog_probe_ready(integer) from service_role;
--   drop function if exists public.list_mcp_catalog_probe_ready(integer);
--   revoke all on function public.touch_mcp_catalog_probe_queue(text, text, timestamptz, text) from service_role;
--   drop function if exists public.touch_mcp_catalog_probe_queue(text, text, timestamptz, text);
--   revoke all on function public.mcp_catalog_probe_queue_metrics() from service_role;
--   drop function if exists public.mcp_catalog_probe_queue_metrics();
--   revoke all on function public.snapshot_mcp_catalog_probe_queue() from service_role;
--   drop function if exists public.snapshot_mcp_catalog_probe_queue();
--   revoke all on public.mcp_catalog_probe_queue_daily from service_role;
--   drop table if exists public.mcp_catalog_probe_queue_daily;
--   revoke all on public.mcp_catalog_probe_queue from service_role;
--   drop table if exists public.mcp_catalog_probe_queue;
-- ============================================================

-- ------------------------------------------------------------
-- The queue
-- ------------------------------------------------------------

create table if not exists public.mcp_catalog_probe_queue (
  registry_name text primary key
    references public.mcp_catalog_servers (registry_name) on delete cascade,
  -- pending: never probed; leased: claimed by a run; ready: probed and
  -- connectable, waiting for the sourcing/publish step; waiting: failed or
  -- skipped, due again at next_probe_at; done: published or edited, re-checked
  -- at next_probe_at.
  state text not null default 'pending'
    check (state in ('pending', 'leased', 'ready', 'waiting', 'done')),
  attempts integer not null default 0 check (attempts >= 0),
  lease_token uuid,
  lease_expires_at timestamptz,
  next_probe_at timestamptz not null default now(),
  last_probed_at timestamptz,
  last_outcome text,
  last_skip_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The claim's exact predicate: due rows in probe order.
create index if not exists idx_mcp_catalog_probe_queue_due
  on public.mcp_catalog_probe_queue (next_probe_at, registry_name)
  where state in ('pending', 'waiting', 'ready', 'done');

-- The model step's ready supply, oldest first.
create index if not exists idx_mcp_catalog_probe_queue_ready
  on public.mcp_catalog_probe_queue (updated_at, registry_name)
  where state = 'ready';

alter table public.mcp_catalog_probe_queue enable row level security;

revoke all on public.mcp_catalog_probe_queue from public, anon, authenticated;
grant all on public.mcp_catalog_probe_queue to service_role;

create policy "mcp_catalog_probe_queue_service_role"
  on public.mcp_catalog_probe_queue
  for all
  to service_role
  using (true)
  with check (true);

-- ------------------------------------------------------------
-- Arrival: every active, unblocked mirror row has a queue row
-- ------------------------------------------------------------

create or replace function private.mcp_catalog_probe_enqueue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active' and new.blocked_at is null then
    insert into public.mcp_catalog_probe_queue (registry_name)
    values (new.registry_name)
    on conflict (registry_name) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.mcp_catalog_probe_enqueue() from public, anon, authenticated;

drop trigger if exists mcp_catalog_probe_enqueue on public.mcp_catalog_servers;
create trigger mcp_catalog_probe_enqueue
  after insert or update of status, blocked_at on public.mcp_catalog_servers
  for each row execute function private.mcp_catalog_probe_enqueue();

-- Seed the existing mirror. `fetched_at` moves only when the sync writes a
-- changed row, so it is the closest available proxy for when a row arrived.
insert into public.mcp_catalog_probe_queue (registry_name, created_at, next_probe_at, updated_at)
select s.registry_name,
       least(now(), coalesce(s.fetched_at, now())),
       now(),
       now()
  from public.mcp_catalog_servers s
 where s.status = 'active' and s.blocked_at is null
on conflict (registry_name) do nothing;

-- ------------------------------------------------------------
-- Claim and settle
-- ------------------------------------------------------------

create or replace function public.claim_mcp_catalog_probe_batch(
  p_limit integer default 1000,
  p_lease_seconds integer default 900
)
returns table (
  registry_name text,
  title text,
  title_override text,
  description text,
  name_ar text,
  description_ar text,
  remote_url text,
  remote_override text,
  status text,
  version text,
  published_at timestamptz,
  fetched_at timestamptz,
  registry_icon_url text,
  registry_icon_mime text,
  probe_icon_url text,
  probe_icon_mime text,
  icon_override text,
  featured_rank integer,
  verified_at timestamptz,
  blocked_at timestamptz,
  blocked_reason text,
  auth_mode text,
  probe_auth_mode text,
  api_key_header text,
  api_key_prefix text,
  connectable boolean,
  connectable_reason text,
  probed_at timestamptz,
  lease_token uuid,
  attempts integer
)
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_token uuid := gen_random_uuid();
begin
  return query
  with due as (
    select q.registry_name
      from public.mcp_catalog_probe_queue q
      join public.mcp_catalog_servers s on s.registry_name = q.registry_name
     where s.status = 'active'
       and s.blocked_at is null
       and q.next_probe_at <= now()
       and (
         q.state in ('pending', 'waiting', 'done')
         or (q.state = 'leased' and (q.lease_expires_at is null or q.lease_expires_at < now()))
       )
     order by q.next_probe_at, q.registry_name
     limit greatest(1, least(p_limit, 2000))
     for update of q skip locked
  ),
  claimed as (
    update public.mcp_catalog_probe_queue q
       set state = 'leased',
           lease_token = v_token,
           lease_expires_at = now() + make_interval(secs => greatest(60, least(p_lease_seconds, 3600))),
           attempts = q.attempts + 1,
           updated_at = now()
      from due
     where q.registry_name = due.registry_name
    returning q.registry_name, q.lease_token, q.attempts
  )
  select s.registry_name, s.title, s.title_override, s.description, s.name_ar,
         s.description_ar, s.remote_url, s.remote_override, s.status, s.version,
         s.published_at, s.fetched_at, s.registry_icon_url, s.registry_icon_mime,
         s.probe_icon_url, s.probe_icon_mime, s.icon_override, s.featured_rank,
         s.verified_at, s.blocked_at, s.blocked_reason, s.auth_mode,
         s.probe_auth_mode, s.api_key_header, s.api_key_prefix, s.connectable,
         s.connectable_reason, s.probed_at, c.lease_token, c.attempts
    from claimed c
    join public.mcp_catalog_servers s on s.registry_name = c.registry_name;
end;
$$;

revoke all on function public.claim_mcp_catalog_probe_batch(integer, integer)
  from public, anon, authenticated;
grant execute on function public.claim_mcp_catalog_probe_batch(integer, integer)
  to service_role;

comment on function public.claim_mcp_catalog_probe_batch(integer, integer) is
  'Leases up to p_limit due catalogue probe rows under one lease token. The deterministic probe batch path. Service role only.';

create or replace function public.list_mcp_catalog_probe_ready(p_limit integer default 20)
returns table (
  registry_name text,
  title text,
  title_override text,
  description text,
  name_ar text,
  description_ar text,
  remote_url text,
  remote_override text,
  status text,
  version text,
  published_at timestamptz,
  fetched_at timestamptz,
  registry_icon_url text,
  registry_icon_mime text,
  probe_icon_url text,
  probe_icon_mime text,
  icon_override text,
  featured_rank integer,
  verified_at timestamptz,
  blocked_at timestamptz,
  blocked_reason text,
  auth_mode text,
  probe_auth_mode text,
  api_key_header text,
  api_key_prefix text,
  connectable boolean,
  connectable_reason text,
  probed_at timestamptz
)
language sql
stable
security definer
set search_path = 'public'
as $$
  select s.registry_name, s.title, s.title_override, s.description, s.name_ar,
         s.description_ar, s.remote_url, s.remote_override, s.status, s.version,
         s.published_at, s.fetched_at, s.registry_icon_url, s.registry_icon_mime,
         s.probe_icon_url, s.probe_icon_mime, s.icon_override, s.featured_rank,
         s.verified_at, s.blocked_at, s.blocked_reason, s.auth_mode,
         s.probe_auth_mode, s.api_key_header, s.api_key_prefix, s.connectable,
         s.connectable_reason, s.probed_at
    from public.mcp_catalog_probe_queue q
    join public.mcp_catalog_servers s on s.registry_name = q.registry_name
   where q.state = 'ready'
     and s.status = 'active'
     and s.blocked_at is null
   order by q.updated_at, s.registry_name
   limit greatest(1, least(p_limit, 20));
$$;

revoke all on function public.list_mcp_catalog_probe_ready(integer)
  from public, anon, authenticated;
grant execute on function public.list_mcp_catalog_probe_ready(integer)
  to service_role;

comment on function public.list_mcp_catalog_probe_ready(integer) is
  'The probed-and-connectable rows the sourcing/model step may work on, oldest first, capped at 20. Service role only.';

create or replace function public.settle_mcp_catalog_probe_batch(p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_item jsonb;
  v_count integer := 0;
  v_registry text;
  v_token uuid;
  v_state text;
  v_next timestamptz;
  v_outcome text;
begin
  for v_item in
    select value from jsonb_array_elements(coalesce(p_results, '[]'::jsonb))
  loop
    v_registry := v_item ->> 'registryName';
    v_token := (v_item ->> 'leaseToken')::uuid;
    v_state := v_item ->> 'state';
    v_next := coalesce((v_item ->> 'nextProbeAt')::timestamptz, now());
    v_outcome := v_item ->> 'outcome';

    update public.mcp_catalog_probe_queue q
       set state = v_state,
           lease_token = null,
           lease_expires_at = null,
           last_probed_at = now(),
           last_outcome = v_outcome,
           last_skip_reason = v_item ->> 'skipReason',
           next_probe_at = v_next,
           updated_at = now()
     where q.registry_name = v_registry
       and q.lease_token = v_token
       and q.state = 'leased';

    if found then
      v_count := v_count + 1;

      update public.mcp_catalog_servers s
         set connectable = nullif(v_item ->> 'connectable', '')::boolean,
             connectable_reason = v_item ->> 'reason',
             probe_auth_mode = nullif(v_item ->> 'authMode', ''),
             probed_at = now(),
             probe_icon_url = v_item ->> 'iconUrl',
             probe_icon_mime = v_item ->> 'iconMime'
       where s.registry_name = v_registry;

      if v_item ->> 'skipReason' is not null then
        insert into public.mcp_catalog_verification_events
          (registry_name, actor, action, source, evidence)
        values (
          v_registry,
          'agent:mcp-catalog',
          'skip',
          'none',
          jsonb_build_object(
            'reason', v_item ->> 'skipReason',
            'detail', v_item ->> 'skipDetail'
          )
        );
      end if;
    end if;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.settle_mcp_catalog_probe_batch(jsonb)
  from public, anon, authenticated;
grant execute on function public.settle_mcp_catalog_probe_batch(jsonb)
  to service_role;

comment on function public.settle_mcp_catalog_probe_batch(jsonb) is
  'Settles one claimed probe page under its lease tokens, writes the measured verdict and records skips. Service role only.';

create or replace function public.touch_mcp_catalog_probe_queue(
  p_registry_name text,
  p_state text,
  p_next_probe_at timestamptz default null,
  p_outcome text default null
)
returns void
language sql
security definer
set search_path = 'public'
as $$
  update public.mcp_catalog_probe_queue q
     set state = p_state,
         lease_token = null,
         lease_expires_at = null,
         next_probe_at = coalesce(p_next_probe_at, now()),
         last_outcome = coalesce(p_outcome, q.last_outcome),
         updated_at = now()
   where q.registry_name = p_registry_name;
$$;

revoke all on function public.touch_mcp_catalog_probe_queue(text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.touch_mcp_catalog_probe_queue(text, text, timestamptz, text)
  to service_role;

comment on function public.touch_mcp_catalog_probe_queue(text, text, timestamptz, text) is
  'Moves a queue row after a catalogue act (verify, withdraw, skip, mark, copy). Service role only.';

-- ------------------------------------------------------------
-- Metrics and the observable arrival-vs-drain invariant
-- ------------------------------------------------------------

create table if not exists public.mcp_catalog_probe_queue_daily (
  day date primary key,
  backlog bigint not null default 0,
  oldest_eligible_at timestamptz,
  arrivals bigint not null default 0,
  drained bigint not null default 0,
  store_visible bigint not null default 0,
  unverified bigint not null default 0,
  captured_at timestamptz not null default now()
);

alter table public.mcp_catalog_probe_queue_daily enable row level security;

revoke all on public.mcp_catalog_probe_queue_daily from public, anon, authenticated;
grant all on public.mcp_catalog_probe_queue_daily to service_role;

create policy "mcp_catalog_probe_queue_daily_service_role"
  on public.mcp_catalog_probe_queue_daily
  for all
  to service_role
  using (true)
  with check (true);

create or replace function public.snapshot_mcp_catalog_probe_queue()
returns void
language sql
security definer
set search_path = 'public'
as $$
  insert into public.mcp_catalog_probe_queue_daily
    (day, backlog, oldest_eligible_at, arrivals, drained, store_visible, unverified, captured_at)
  select current_date,
         (select count(*)
            from public.mcp_catalog_probe_queue q
            join public.mcp_catalog_servers s on s.registry_name = q.registry_name
           where s.status = 'active' and s.blocked_at is null
             and (
               (q.state in ('pending', 'waiting') and q.next_probe_at <= now())
               or (q.state = 'leased' and (q.lease_expires_at is null or q.lease_expires_at < now()))
             )),
         (select min(q.next_probe_at)
            from public.mcp_catalog_probe_queue q
            join public.mcp_catalog_servers s on s.registry_name = q.registry_name
           where s.status = 'active' and s.blocked_at is null
             and (
               (q.state in ('pending', 'waiting') and q.next_probe_at <= now())
               or (q.state = 'leased' and (q.lease_expires_at is null or q.lease_expires_at < now()))
             )),
         (select count(*) from public.mcp_catalog_probe_queue where created_at::date = current_date),
         (select count(*) from public.mcp_catalog_probe_queue where last_probed_at::date = current_date),
         (select count(*)
            from public.mcp_catalog_servers
           where status = 'active' and blocked_at is null
             and verified_at is not null and connectable),
         (select count(*)
            from public.mcp_catalog_servers
           where status = 'active' and blocked_at is null and verified_at is null),
         now()
  on conflict (day) do update
    set backlog = excluded.backlog,
        oldest_eligible_at = excluded.oldest_eligible_at,
        arrivals = excluded.arrivals,
        drained = excluded.drained,
        store_visible = excluded.store_visible,
        unverified = excluded.unverified,
        captured_at = excluded.captured_at;
$$;

revoke all on function public.snapshot_mcp_catalog_probe_queue()
  from public, anon, authenticated;
grant execute on function public.snapshot_mcp_catalog_probe_queue()
  to service_role;

create or replace function public.mcp_catalog_probe_queue_metrics()
returns table (
  due_count bigint,
  oldest_eligible_at timestamptz,
  arrivals_7d bigint,
  drained_7d bigint,
  arrivals_per_day double precision,
  drained_per_day double precision,
  last_drained_at timestamptz,
  store_visible bigint,
  unverified bigint,
  trend jsonb
)
language sql
stable
security definer
set search_path = 'public'
as $$
  with due as (
    select q.next_probe_at
      from public.mcp_catalog_probe_queue q
      join public.mcp_catalog_servers s on s.registry_name = q.registry_name
     where s.status = 'active' and s.blocked_at is null
       and (
         (q.state in ('pending', 'waiting') and q.next_probe_at <= now())
         or (q.state = 'leased' and (q.lease_expires_at is null or q.lease_expires_at < now()))
       )
  ),
  counts as (
    select
      (select count(*) from due)::bigint as due_count,
      (select min(next_probe_at) from due) as oldest_eligible_at,
      (select count(*) from public.mcp_catalog_probe_queue
        where created_at > now() - interval '7 days')::bigint as arrivals_7d,
      (select count(*) from public.mcp_catalog_probe_queue
        where last_probed_at > now() - interval '7 days')::bigint as drained_7d,
      (select max(last_probed_at) from public.mcp_catalog_probe_queue) as last_drained_at,
      (select count(*) from public.mcp_catalog_servers
        where status = 'active' and blocked_at is null
          and verified_at is not null and connectable)::bigint as store_visible,
      (select count(*) from public.mcp_catalog_servers
        where status = 'active' and blocked_at is null
          and verified_at is null)::bigint as unverified
  )
  select c.due_count,
         c.oldest_eligible_at,
         c.arrivals_7d,
         c.drained_7d,
         (c.arrivals_7d::double precision / 7.0),
         (c.drained_7d::double precision / 7.0),
         c.last_drained_at,
         c.store_visible,
         c.unverified,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'day', d.day,
                      'backlog', d.backlog,
                      'arrivals', d.arrivals,
                      'drained', d.drained,
                      'storeVisible', d.store_visible,
                      'unverified', d.unverified
                    )
                    order by d.day
                  )
             from public.mcp_catalog_probe_queue_daily d
            where d.day > current_date - interval '7 days'
         ), '[]'::jsonb) as trend
    from counts c;
$$;

revoke all on function public.mcp_catalog_probe_queue_metrics()
  from public, anon, authenticated;
grant execute on function public.mcp_catalog_probe_queue_metrics()
  to service_role;

comment on function public.mcp_catalog_probe_queue_metrics() is
  'Probe queue backlog, oldest-eligible age, arrivals/day, drain/day, store-visible and unverified trend. Service role only.';

-- The daily snapshot job records the seven-day trend the health check reads.
do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'mcp-catalog-probe-queue-metrics') then
    perform cron.schedule(
      'mcp-catalog-probe-queue-metrics',
      '20 4 * * *',
      $$select public.snapshot_mcp_catalog_probe_queue()$$
    );
  end if;
end;
$do$;

insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, interval '26 hours', 'mcp'
  from cron.job j
 where j.jobname = 'mcp-catalog-probe-queue-metrics'
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;
