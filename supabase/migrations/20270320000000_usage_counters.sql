-- ============================================================
-- Metered actions read maintained counters, not the whole ledger (#2528)
--
-- Every admission of an assistant turn counted `chat.agent.turn` rows in
-- `usage_events` from scratch: the member's Damascus day, the member's Damascus
-- month and the deployment's Damascus day. The third count has no member
-- predicate, so a day's admissions did quadratic work in the day's turns, and
-- the project-cap trigger repeated the same count on every insert.
--
-- `usage_counters` is the maintained meter beside the append-only ledger:
--
--   subject       'u:<uuid>' for a member, 'project' for the deployment
--   action_key    the `usage_limits` key
--   window_name   daily, monthly or lifetime
--   window_start  the start of that window, from the event's `created_at`
--   count         the number of matching ledger rows in that window
--
-- The row is keyed by `(subject, action_key, window_name, window_start)`; the
-- window name is part of the key so a daily and a monthly window that share a
-- start (the first Damascus day of a month) remain two distinct rows.
--
-- Triggers on `usage_events` maintain the counters in the same transaction as
-- the ledger row, for every action in `usage_limits`: the project subject for
-- every event, and the member subject for signed-in events. Visitor caps keep
-- their ledger read because a visitor is counted by the union of cookie and
-- addressed session, which is not one counter subject.
--
-- Retention follows the window: daily rows older than yesterday and monthly
-- rows from an earlier month are removed on the next counter write; lifetime
-- rows stay. `public.rebuild_usage_counters()` recomputes the current rows from
-- the ledger for repair and tests.
--
-- `chat_agent_allowance` reads three counter rows. The project-cap triggers
-- and the member cap reads in `record_usage` read the same counters. The
-- composite `(action_key, user_id, created_at DESC)` index stays for ledger
-- audits, reconciliation and the visitor fallback.
--
-- Rollback:
--   drop trigger if exists trg_usage_events_counters on public.usage_events;
--   drop function if exists public.rebuild_usage_counters();
--   drop function if exists private.usage_used(text, uuid, text, text, text);
--   drop function if exists private.window_start_at(text, timestamptz);
--   restore the bodies from 20270207000000_chat_agent_allowance_project_used.sql,
--   20270205000000_pricing_windows_and_topups.sql,
--   20261214120000_web_search_allowance.sql and
--   20261110120000_chat_agent_allowance.sql;
--   drop table if exists public.usage_counters;
--   drop index if exists public.idx_usage_events_action_member_window;
-- ============================================================

-- ------------------------------------------------------------
-- The window start for an arbitrary instant
-- ------------------------------------------------------------

create or replace function private.window_start_at(p_window text, p_at timestamptz)
returns timestamptz
language sql
stable
set search_path = 'public'
as $$
  select case
    when p_window = 'daily' then
      date_trunc('day', p_at at time zone 'Asia/Damascus') at time zone 'Asia/Damascus'
    when p_window = 'monthly' then
      date_trunc('month', p_at at time zone 'Asia/Damascus') at time zone 'Asia/Damascus'
    else '-infinity'::timestamptz
  end;
$$;

revoke all on function private.window_start_at(text, timestamptz) from public, anon, authenticated;

create or replace function private.window_start(p_window text)
returns timestamptz
language sql
stable
set search_path = 'public'
as $$
  select private.window_start_at(p_window, now());
$$;

revoke all on function private.window_start(text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- The counter table
-- ------------------------------------------------------------

create table if not exists public.usage_counters (
  subject text not null,
  action_key text not null,
  window_name text not null check (window_name in ('lifetime', 'daily', 'monthly')),
  window_start timestamptz not null,
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (subject, action_key, window_name, window_start)
);

create index if not exists idx_usage_counters_window_start
  on public.usage_counters (window_start);

alter table public.usage_counters enable row level security;

revoke all on public.usage_counters from public, anon, authenticated;
grant select on public.usage_counters to service_role;

comment on table public.usage_counters is
  'Maintained meter beside usage_events: one row per (subject, action_key, window_name, window_start). Derived from the ledger, never the source of truth (#2528).';

comment on column public.usage_counters.subject is
  'u:<uuid> for a member, project for the deployment-wide row.';
comment on column public.usage_counters.window_start is
  'Start of the window computed from the event''s created_at in Asia/Damascus; -infinity for lifetime.';

-- The two member counts in record_usage and the reconciliation reads become an
-- Index Cond instead of always filtering the action window.
create index if not exists idx_usage_events_action_member_window
  on public.usage_events (action_key, user_id, created_at desc);

-- ------------------------------------------------------------
-- Counting helpers
-- ------------------------------------------------------------

create or replace function private.usage_counter_value(
  p_subject text,
  p_action_key text,
  p_window text,
  p_window_start timestamptz
)
returns integer
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce((
    select c.count
      from public.usage_counters c
     where c.subject = p_subject
       and c.action_key = p_action_key
       and c.window_name = p_window
       and c.window_start = p_window_start
  ), 0);
$$;

revoke all on function private.usage_counter_value(text, text, text, timestamptz)
  from public, anon, authenticated;

-- The count for one subject and window. Members read the counter; visitors
-- still read the ledger because their identity is the union of cookie and
-- address, not a single counter subject.
create or replace function private.usage_used(
  p_action_key text,
  p_user_id uuid,
  p_visitor_key text,
  p_ip_hash text,
  p_window text
)
returns integer
language sql
stable
security definer
set search_path = 'public'
as $$
  select case
    when p_user_id is not null then private.usage_counter_value(
      'u:' || p_user_id::text,
      p_action_key,
      p_window,
      private.window_start(p_window)
    )
    else private.usage_count(
      p_action_key,
      null,
      p_visitor_key,
      p_ip_hash,
      private.window_start(p_window)
    )
  end;
$$;

revoke all on function private.usage_used(text, uuid, text, text, text)
  from public, anon, authenticated;

-- One atomic increment or decrement. Expired rows for the same subject and
-- action are pruned here so the table stays bounded by active windows.
create or replace function private.bump_usage_counter(
  p_subject text,
  p_action_key text,
  p_window text,
  p_window_start timestamptz,
  p_delta integer
)
returns void
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if p_delta > 0 then
    insert into public.usage_counters
      (subject, action_key, window_name, window_start, count)
    values
      (p_subject, p_action_key, p_window, p_window_start, p_delta)
    on conflict (subject, action_key, window_name, window_start)
    do update
       set count = usage_counters.count + excluded.count,
           updated_at = now();
  else
    update public.usage_counters
       set count = greatest(usage_counters.count + p_delta, 0),
           updated_at = now()
     where subject = p_subject
       and action_key = p_action_key
       and window_name = p_window
       and window_start = p_window_start;
  end if;

  delete from public.usage_counters
   where subject = p_subject
     and action_key = p_action_key
     and (
       (window_name = 'daily' and window_start < private.window_start('daily') - interval '1 day')
       or (window_name = 'monthly' and window_start < private.window_start('monthly'))
     );
end;
$$;

revoke all on function private.bump_usage_counter(text, text, text, timestamptz, integer)
  from public, anon, authenticated;

-- ------------------------------------------------------------
-- The trigger that keeps counters in step with the ledger
-- ------------------------------------------------------------

create or replace function private.maintain_usage_counters()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_limit public.usage_limits;
  v_event public.usage_events;
  v_delta integer;
  v_window text;
  v_start timestamptz;
begin
  if tg_op = 'DELETE' then
    v_event := old;
    v_delta := -1;
  else
    v_event := new;
    v_delta := 1;
  end if;

  select * into v_limit from public.usage_limits l where l.key = v_event.action_key;
  if not found then
    return null;
  end if;

  for v_window in
    select distinct w
      from (values (v_limit."window"), (v_limit.secondary_window)) as t(w)
     where t.w is not null
  loop
    v_start := private.window_start_at(v_window, v_event.created_at);

    perform private.bump_usage_counter(
      'project', v_event.action_key, v_window, v_start, v_delta
    );

    if v_event.user_id is not null then
      perform private.bump_usage_counter(
        'u:' || v_event.user_id::text,
        v_event.action_key,
        v_window,
        v_start,
        v_delta
      );
    end if;
  end loop;

  return null;
end;
$$;

revoke all on function private.maintain_usage_counters() from public, anon, authenticated;

drop trigger if exists trg_usage_events_counters on public.usage_events;
create trigger trg_usage_events_counters
  after insert or delete on public.usage_events
  for each row execute function private.maintain_usage_counters();

-- ------------------------------------------------------------
-- Rebuild: the ledger can always reconstruct the meter
-- ------------------------------------------------------------

create or replace function public.rebuild_usage_counters()
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_limit public.usage_limits;
  v_window text;
  v_start timestamptz;
  v_rows integer;
begin
  delete from public.usage_counters where subject is not null;

  for v_limit in select * from public.usage_limits loop
    for v_window in
      select distinct w
        from (values (v_limit."window"), (v_limit.secondary_window)) as t(w)
       where t.w is not null
    loop
      v_start := private.window_start(v_window);

      insert into public.usage_counters
        (subject, action_key, window_name, window_start, count)
      select
        'project',
        v_limit.key,
        v_window,
        v_start,
        count(*)::integer
      from public.usage_events e
      where e.action_key = v_limit.key
        and e.created_at >= v_start;

      insert into public.usage_counters
        (subject, action_key, window_name, window_start, count)
      select
        'u:' || e.user_id::text,
        v_limit.key,
        v_window,
        v_start,
        count(*)::integer
      from public.usage_events e
      where e.action_key = v_limit.key
        and e.user_id is not null
        and e.created_at >= v_start
      group by e.user_id;
    end loop;
  end loop;

  select count(*)::integer into v_rows from public.usage_counters;
  return v_rows;
end;
$$;

revoke all on function public.rebuild_usage_counters() from public, anon, authenticated;
grant execute on function public.rebuild_usage_counters() to service_role;

comment on function public.rebuild_usage_counters() is
  'Recompute current usage_counters rows from usage_events; returns the number of rows written (#2528).';

-- ------------------------------------------------------------
-- record_usage reads the counters for member caps
-- ------------------------------------------------------------

create or replace function public.record_usage(
  p_action_key text,
  p_user_id uuid,
  p_visitor_key text default null,
  p_ip_hash text default null,
  p_client_event_id uuid default null,
  p_dedupe_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_limit public.usage_limits;
  v_plan text;
  v_admin boolean := false;
  v_cap integer;
  v_used integer;
  v_primary_cap integer;
  v_primary_used integer;
  v_primary_start timestamptz;
  v_secondary_cap integer;
  v_secondary_used integer;
  v_secondary_start timestamptz;
  v_window text;
  v_start timestamptz;
  v_exhausted boolean;
  v_topup boolean := false;
  v_event_id uuid;
  v_visitor_key text;
  v_ip_hash text;
  v_primary_window text;
  v_secondary_window text;
  v_subject text;
begin
  select * into v_limit from public.usage_limits where key = p_action_key;
  if not found then
    raise exception 'unknown usage action %', p_action_key using errcode = '22023';
  end if;

  v_visitor_key := nullif(btrim(p_visitor_key), '');
  v_ip_hash := nullif(btrim(p_ip_hash), '');

  if p_user_id is null and v_visitor_key is null and v_ip_hash is null then
    raise exception 'a counted action needs a signed-in user or a visitor'
      using errcode = '22023';
  end if;

  if p_user_id is not null then
    select coalesce(u.is_admin, false) into v_admin
      from public.users u where u.id = p_user_id;
    v_admin := coalesce(v_admin, false);
    v_plan := private.effective_plan(p_user_id);
    v_primary_cap := case when v_plan = 'pro' then v_limit.pro_cap else v_limit.free_cap end;
    v_subject := 'u:' || p_user_id::text;
  else
    v_plan := 'visitor';
    v_primary_cap := v_limit.visitor_cap;
    v_subject := case
      when v_visitor_key is not null then 'v:' || v_visitor_key
      else 'ip:' || v_ip_hash
    end;
  end if;

  v_primary_start := private.window_start(v_limit.window);
  v_primary_window := v_limit.window;

  if v_limit.secondary_window is not null then
    v_secondary_cap := case
      when v_plan = 'pro' then v_limit.secondary_pro_cap
      when v_plan = 'visitor' then v_limit.secondary_visitor_cap
      else v_limit.secondary_free_cap
    end;
    v_secondary_start := private.window_start(v_limit.secondary_window);
    v_secondary_window := v_limit.secondary_window;
  end if;

  -- Replay checks use the earlier floor: an event in either window is a replay.
  v_start := least(v_primary_start, coalesce(v_secondary_start, v_primary_start));

  if v_admin then
    return jsonb_build_object(
      'allowed', true,
      'duplicate', false,
      'eventId', null,
      'counter', jsonb_build_object(
        'key', v_limit.key,
        'label', v_limit.label_ar,
        'window', v_limit.window,
        'cap', 0,
        'used', 0,
        'remaining', 0,
        'topup', false
      )
    );
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_subject, 0));

  if p_dedupe_key is not null then
    if exists (
      select 1
        from public.usage_events e
       where e.action_key = p_action_key
         and e.dedupe_key = p_dedupe_key
         and e.created_at >= v_start
         and (
           (p_user_id is not null and e.user_id = p_user_id)
           or (
             p_user_id is null
             and e.user_id is null
             and (
               (v_visitor_key is not null and e.visitor_key = v_visitor_key)
               or (v_visitor_key is null and e.ip_hash = v_ip_hash)
             )
           )
         )
    ) then
      v_primary_used := private.usage_used(
        p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_primary_window
      );
      return jsonb_build_object(
        'allowed', true,
        'duplicate', true,
        'eventId', null,
        'counter', jsonb_build_object(
          'key', v_limit.key,
          'label', v_limit.label_ar,
          'window', v_limit.window,
          'cap', v_primary_cap,
          'used', v_primary_used,
          'remaining', greatest(v_primary_cap - v_primary_used, 0),
          'topup', false
        )
      );
    end if;
  end if;

  if p_client_event_id is not null then
    if exists (
      select 1
        from public.usage_events e
       where e.client_event_id = p_client_event_id
         and (
           (p_user_id is not null and e.user_id = p_user_id)
           or (
             p_user_id is null
             and e.user_id is null
             and (
               (v_visitor_key is not null and e.visitor_key = v_visitor_key)
               or (v_visitor_key is null and e.ip_hash = v_ip_hash)
             )
           )
         )
    ) then
      v_primary_used := private.usage_used(
        p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_primary_window
      );
      return jsonb_build_object(
        'allowed', true,
        'duplicate', true,
        'eventId', null,
        'counter', jsonb_build_object(
          'key', v_limit.key,
          'label', v_limit.label_ar,
          'window', v_limit.window,
          'cap', v_primary_cap,
          'used', v_primary_used,
          'remaining', greatest(v_primary_cap - v_primary_used, 0),
          'topup', false
        )
      );
    end if;
  end if;

  v_primary_used := private.usage_used(
    p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_primary_window
  );

  if v_limit.secondary_window is not null then
    v_secondary_used := private.usage_used(
      p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_secondary_window
    );
  end if;

  -- The counter shown to the member is the one closest to exhaustion.
  if v_limit.secondary_window is not null
     and (v_secondary_cap - v_secondary_used) <= (v_primary_cap - v_primary_used) then
    v_cap := v_secondary_cap;
    v_used := v_secondary_used;
    v_window := v_limit.secondary_window;
  else
    v_cap := v_primary_cap;
    v_used := v_primary_used;
    v_window := v_limit.window;
  end if;

  v_exhausted := v_primary_used >= v_primary_cap
    or (v_limit.secondary_window is not null and v_secondary_used >= v_secondary_cap);

  if v_exhausted then
    -- A top-up is a member's own property, so no visitor can draw one, and
    -- only the turn action spends it. Included turns were tried first.
    if p_user_id is not null
       and p_action_key = 'chat.agent.turn'
       and public.consume_turn_topup(p_user_id) then
      v_topup := true;
    else
      return jsonb_build_object(
        'allowed', false,
        'duplicate', false,
        'eventId', null,
        'counter', jsonb_build_object(
          'key', v_limit.key,
          'label', v_limit.label_ar,
          'window', v_window,
          'cap', v_cap,
          'used', v_used,
          'remaining', 0,
          'topup', false
        )
      );
    end if;
  end if;

  insert into public.usage_events (
    user_id, visitor_key, ip_hash, action_key, client_event_id, dedupe_key, topup
  ) values (
    p_user_id,
    case when p_user_id is null then v_visitor_key end,
    v_ip_hash,
    p_action_key,
    p_client_event_id,
    p_dedupe_key,
    v_topup
  )
  returning id into v_event_id;

  return jsonb_build_object(
    'allowed', true,
    'duplicate', false,
    'eventId', v_event_id,
    'counter', jsonb_build_object(
      'key', v_limit.key,
      'label', v_limit.label_ar,
      'window', v_window,
      'cap', v_cap,
      'used', v_used + 1,
      'remaining', greatest(v_cap - v_used - 1, 0),
      'topup', v_topup
    )
  );
end;
$$;

revoke all on function public.record_usage(text, uuid, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.record_usage(text, uuid, text, text, uuid, text)
  to service_role;

-- ------------------------------------------------------------
-- Project caps read the project counter row
-- ------------------------------------------------------------

create or replace function private.enforce_chat_agent_project_cap()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_limit integer;
  v_used  integer;
begin
  if new.action_key <> 'chat.agent.turn' then
    return new;
  end if;

  select s.chat_agent_project_daily_turns
    into v_limit
    from public.app_settings s
   where s.id;

  perform pg_advisory_xact_lock(hashtextextended('usage:chat.agent.turn:project', 0));

  v_used := private.usage_counter_value(
    'project', 'chat.agent.turn', 'daily', private.damascus_day_start()
  );

  if v_used >= coalesce(v_limit, 0) then
    raise exception 'chat agent project daily allowance reached' using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_agent_project_cap() from public, anon, authenticated;

drop trigger if exists trg_usage_events_chat_agent_project on public.usage_events;
create trigger trg_usage_events_chat_agent_project
  before insert on public.usage_events
  for each row execute function private.enforce_chat_agent_project_cap();

create or replace function private.enforce_web_search_project_cap()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_limit integer;
  v_used  integer;
begin
  if new.action_key <> 'web.search' then
    return new;
  end if;

  select s.chat_agent_web_search_project_daily_turns
    into v_limit
    from public.app_settings s
   where s.id;

  perform pg_advisory_xact_lock(hashtextextended('usage:web.search:project', 0));

  v_used := private.usage_counter_value(
    'project', 'web.search', 'daily', private.damascus_day_start()
  );

  if v_used >= coalesce(v_limit, 0) then
    raise exception 'web search project daily allowance reached' using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_web_search_project_cap() from public, anon, authenticated;

drop trigger if exists trg_usage_events_web_search_project on public.usage_events;
create trigger trg_usage_events_web_search_project
  before insert on public.usage_events
  for each row execute function private.enforce_web_search_project_cap();

-- ------------------------------------------------------------
-- chat_agent_allowance: three counter lookups, no ledger scan
-- ------------------------------------------------------------

create or replace function public.chat_agent_allowance(p_user_id uuid)
returns table (
  plan          text,
  member_used   integer,
  member_cap    integer,
  project_used  integer,
  project_limit integer,
  resets_at     timestamptz
)
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_admin boolean;
  v_plan text;
  v_limit public.usage_limits;
  v_day_cap integer;
  v_day_used integer;
  v_month_cap integer;
  v_month_used integer;
  v_topups integer;
  v_project_limit integer;
  v_project_used integer;
  v_local_day timestamp := now() at time zone 'Asia/Damascus';
begin
  select coalesce(u.is_admin, false) into v_admin
    from public.users u where u.id = p_user_id;
  v_admin := coalesce(v_admin, false);
  v_plan := case when v_admin then 'pro' else private.effective_plan(p_user_id) end;

  select * into v_limit from public.usage_limits where key = 'chat.agent.turn';

  v_day_cap := case when v_plan = 'pro' then v_limit.pro_cap else v_limit.free_cap end;
  v_month_cap := case
    when v_plan = 'pro' then v_limit.secondary_pro_cap
    else v_limit.secondary_free_cap
  end;
  v_topups := case
    when p_user_id is null or v_admin then 0
    else public.turn_topup_balance(p_user_id)
  end;

  v_day_used := private.usage_counter_value(
    'u:' || p_user_id::text,
    'chat.agent.turn',
    'daily',
    private.damascus_day_start()
  );

  v_month_used := private.usage_counter_value(
    'u:' || p_user_id::text,
    'chat.agent.turn',
    'monthly',
    private.window_start('monthly')
  );

  select s.chat_agent_project_daily_turns into v_project_limit
    from public.app_settings s where s.id;

  v_project_used := private.usage_counter_value(
    'project',
    'chat.agent.turn',
    'daily',
    private.damascus_day_start()
  );

  return query
    select v_plan,
           -- Every event is in both windows, so the month is a superset of the
           -- day inside it. The larger count against the larger cap is the one
           -- that tells the composer whether a turn can start at all.
           greatest(v_day_used, v_month_used),
           greatest(coalesce(v_day_cap, 0), coalesce(v_month_cap, 0)) + coalesce(v_topups, 0),
           coalesce(v_project_used, 0),
           coalesce(v_project_limit, 0),
           case
             when (coalesce(v_day_cap, 0) - v_day_used) <=
                  (coalesce(v_month_cap, 0) - v_month_used) then
               (date_trunc('day', v_local_day) + interval '1 day') at time zone 'Asia/Damascus'
             else
               (date_trunc('month', v_local_day) + interval '1 month') at time zone 'Asia/Damascus'
           end;
end;
$$;

revoke all on function public.chat_agent_allowance(uuid) from public, anon, authenticated;
grant execute on function public.chat_agent_allowance(uuid) to service_role;

comment on function public.chat_agent_allowance(uuid) is
  'The assistant''s two meters for an account from usage_counters: the member''s binding window and the project''s real day count (ADR-0113, #2528).';

-- ------------------------------------------------------------
-- The account card reads the same counters
-- ------------------------------------------------------------

create or replace function public.get_usage_counters(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_plan text;
  v_expires_at timestamptz;
  v_admin boolean := false;
  v_unlimited boolean := false;
  v_counters jsonb := '[]'::jsonb;
  v_cap integer;
  v_used integer;
  v_secondary_cap integer;
  v_secondary_used integer;
  v_row record;
begin
  if p_user_id is not null then
    select coalesce(u.is_admin, false) into v_admin from public.users u where u.id = p_user_id;
    v_unlimited := coalesce(v_admin, false);
    v_plan := private.effective_plan(p_user_id);
    select up.expires_at into v_expires_at
      from public.user_plans up
     where up.user_id = p_user_id
       and up.plan = 'pro'
       and up.expires_at is not null
       and up.expires_at > now()
     order by up.expires_at desc
     limit 1;
  else
    v_plan := 'free';
  end if;

  for v_row in select * from public.usage_limits order by sort_order, key loop
    if v_unlimited then
      v_cap := 0;
      v_used := 0;
    else
      v_cap := case
        when v_plan = 'pro' then v_row.pro_cap
        else v_row.free_cap
      end;
      v_used := private.usage_used(v_row.key, p_user_id, null, null, v_row.window);
    end if;

    v_counters := v_counters || jsonb_build_array(jsonb_build_object(
      'key', v_row.key,
      'label', v_row.label_ar,
      'window', v_row.window,
      'cap', v_cap,
      'used', v_used,
      'remaining', greatest(v_cap - v_used, 0),
      'topup', false
    ));

    if v_row.secondary_window is not null then
      if v_unlimited then
        v_secondary_cap := 0;
        v_secondary_used := 0;
      else
        v_secondary_cap := case
          when v_plan = 'pro' then v_row.secondary_pro_cap
          else v_row.secondary_free_cap
        end;
        v_secondary_used := private.usage_used(
          v_row.key, p_user_id, null, null, v_row.secondary_window
        );
      end if;

      v_counters := v_counters || jsonb_build_array(jsonb_build_object(
        'key', v_row.key || '.' || v_row.secondary_window,
        'label', v_row.label_ar,
        'window', v_row.secondary_window,
        'cap', v_secondary_cap,
        'used', v_secondary_used,
        'remaining', greatest(v_secondary_cap - v_secondary_used, 0),
        'topup', false
      ));
    end if;
  end loop;

  return jsonb_build_object(
    'plan', v_plan,
    'unlimited', v_unlimited,
    'expiresAt', v_expires_at,
    'topupRemaining', case
      when p_user_id is null or v_unlimited then 0
      else public.turn_topup_balance(p_user_id)
    end,
    'counters', v_counters
  );
end;
$$;

revoke all on function public.get_usage_counters(uuid) from public, anon, authenticated;
grant execute on function public.get_usage_counters(uuid) to service_role;

-- ------------------------------------------------------------
-- The Admin Console's per-member counters read the same rows
-- ------------------------------------------------------------

create or replace function public.list_user_usage(
  p_search text default null,
  p_page integer default 1,
  p_page_size integer default 25
)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_term text := nullif(btrim(coalesce(p_search, '')), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total integer;
  v_users jsonb;
begin
  with matched as (
    select u.id, u.name, u.email, u.is_admin
      from public.users u
     where v_term is null
        or u.name ilike '%' || v_term || '%'
        or u.email ilike '%' || v_term || '%'
  ),
  page_rows as (
    select
      m.id,
      m.name,
      m.email,
      m.is_admin,
      case
        when up.plan = 'pro' and up.expires_at is not null and up.expires_at > now()
          then 'pro'
        else 'free'
      end as plan,
      case
        when up.plan = 'pro' and up.expires_at is not null and up.expires_at > now()
          then up.expires_at
      end as expires_at
    from matched m
    left join public.user_plans up on up.user_id = m.id
    order by m.name nulls last, m.email
    limit v_size offset (v_page - 1) * v_size
  ),
  enriched as (
    select
      r.id,
      r.name,
      r.email,
      r.is_admin,
      r.plan,
      r.expires_at,
      (select count(*) from matched) as total,
      coalesce((
        select jsonb_agg(
                 jsonb_build_object(
                   'key', s.key,
                   'label', s.label_ar,
                   'window', s.window,
                   'used', s.used,
                   'cap', s.cap
                 )
                 order by s.sort_order
               )
          from (
            select
              l.key,
              l.label_ar,
              l.window,
              l.sort_order,
              case
                when r.plan = 'pro' then l.pro_cap
                else l.free_cap
              end as cap,
              private.usage_used(l.key, r.id, null, null, l.window) as used
            from public.usage_limits l
          ) s
      ), '[]'::jsonb) as counters
    from page_rows r
  )
  select
    coalesce(max(e.total), 0),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'userId', e.id,
          'name', e.name,
          'email', e.email,
          'plan', e.plan,
          'expiresAt', e.expires_at,
          'unlimited', e.is_admin,
          'counters', e.counters
        )
        order by e.name nulls last, e.email
      ),
      '[]'::jsonb
    )
  into v_total, v_users
  from enriched e;

  return jsonb_build_object(
    'total', v_total,
    'page', v_page,
    'pageSize', v_size,
    'users', v_users
  );
end;
$$;

revoke all on function public.list_user_usage(text, integer, integer) from public;
revoke all on function public.list_user_usage(text, integer, integer) from anon;
revoke all on function public.list_user_usage(text, integer, integer) from authenticated;
grant execute on function public.list_user_usage(text, integer, integer) to service_role;

-- ------------------------------------------------------------
-- Seed the current windows from the existing ledger
-- ------------------------------------------------------------

select public.rebuild_usage_counters();
