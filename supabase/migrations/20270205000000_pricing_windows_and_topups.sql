-- ============================================================
-- The new plan allowances
--
-- * `chat.agent.turn` is metered in two windows at once for Free: 5 a
--   Damascus day and 30 a Damascus calendar month. Pro has 300 a month and no
--   daily limit, so its day cap is set to the same 300 (the month always binds
--   first). Both are checked atomically by `record_usage`.
-- * A Pro member may stack $5 Top-Up Packs of 150 turns. Included turns are
--   spent first; a top-up is drawn only when a window is exhausted. A released
--   turn gives its top-up back, so a failed turn costs nothing.
-- * The one combined `mcp_connected_apps` cap cannot say "one inbound and one
--   outbound", so Free now holds two separate caps of 1 and Pro two of 10.
-- * `mcp.call` is no longer a daily member allowance: a turn's app calls are
--   bounded in the executor at 5 per turn, across both directions.
--
-- Rollback:
--   drop function if exists public.turn_topup_balance(uuid);
--   drop function if exists public.restore_turn_topup(uuid);
--   drop function if exists public.consume_turn_topup(uuid);
--   drop function if exists public.grant_turn_topup(uuid, integer, integer, text, text, text);
--   drop table if exists public.plan_turn_topups;
--   alter table public.usage_events drop column if exists topup;
-- ============================================================

-- ------------------------------------------------------------
-- A calendar-month window, beside the Damascus day
-- ------------------------------------------------------------

create or replace function private.window_start(p_window text)
returns timestamptz
language sql
stable
set search_path = 'public'
as $$
  select case
    when p_window = 'daily' then private.damascus_day_start()
    when p_window = 'monthly' then
      date_trunc('month', now() at time zone 'Asia/Damascus') at time zone 'Asia/Damascus'
    else '-infinity'::timestamptz
  end;
$$;

revoke all on function private.window_start(text) from public, anon, authenticated;

-- A counted action may carry a second window. The columns are nullable so the
-- other counters keep their one-window shape and the pricing page can read both
-- numbers from the same catalogue row.
alter table public.usage_limits
  drop constraint if exists usage_limits_window_check;

alter table public.usage_limits
  add constraint usage_limits_window_check
  check ("window" in ('lifetime', 'daily', 'monthly'));

alter table public.usage_limits
  add column if not exists secondary_window text,
  add column if not exists secondary_visitor_cap integer,
  add column if not exists secondary_free_cap integer,
  add column if not exists secondary_pro_cap integer;

alter table public.usage_limits
  drop constraint if exists usage_limits_secondary_window_check;

alter table public.usage_limits
  add constraint usage_limits_secondary_window_check
  check (secondary_window is null or secondary_window in ('lifetime', 'daily', 'monthly'));

alter table public.usage_limits
  drop constraint if exists usage_limits_secondary_caps_check;

alter table public.usage_limits
  add constraint usage_limits_secondary_caps_check
  check (
    (
      secondary_window is null
      and secondary_visitor_cap is null
      and secondary_free_cap is null
      and secondary_pro_cap is null
    )
    or (
      secondary_window is not null
      and secondary_visitor_cap >= 0
      and secondary_free_cap >= 0
      and secondary_pro_cap >= 0
    )
  );

comment on column public.usage_limits.secondary_window is
  'A second window checked in the same record_usage call; null for a one-window action.';

-- The member's turns: Free 5 a day and 30 a month, Pro 300 a month with no
-- daily limit (its daily cap cannot bind before the monthly one).
update public.usage_limits
   set free_cap = 5,
       pro_cap = 300,
       secondary_window = 'monthly',
       secondary_visitor_cap = 0,
       secondary_free_cap = 30,
       secondary_pro_cap = 300,
       updated_at = now()
 where key = 'chat.agent.turn';

-- The daily member counter is retired. The row stays so older ledgers still
-- read, but no gate spends it: the executor bounds app calls per turn.
update public.usage_limits
   set "window" = 'lifetime',
       visitor_cap = 0,
       free_cap = 2147483647,
       pro_cap = 2147483647,
       updated_at = now()
 where key = 'mcp.call';

-- ------------------------------------------------------------
-- Top-up ledger
-- ------------------------------------------------------------

create table if not exists public.plan_turn_topups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  turns integer not null check (turns > 0),
  consumed integer not null default 0 check (consumed >= 0 and consumed <= turns),
  amount_cents integer not null check (amount_cents >= 0),
  method text not null check (method in ('shamcash', 'efendim', 'other')),
  note text,
  -- A future payment webhook inserts with its own event id; a replay then
  -- collides instead of granting a second pack.
  provider_event_id text unique,
  created_at timestamptz not null default now()
);

create index if not exists idx_plan_turn_topups_open
  on public.plan_turn_topups (user_id, created_at)
  where consumed < turns;

alter table public.plan_turn_topups enable row level security;

revoke all on public.plan_turn_topups from anon, authenticated;
grant select on public.plan_turn_topups to authenticated;

drop policy if exists "plan_turn_topups_owner_read" on public.plan_turn_topups;

create policy "plan_turn_topups_owner_read" on public.plan_turn_topups
  for select to authenticated using (user_id = (select auth.uid()));

comment on table public.plan_turn_topups is
  'A Pro member''s stackable packs of extra turns; included allowance is always spent first.';

create or replace function public.grant_turn_topup(
  p_user_id uuid,
  p_turns integer,
  p_amount_cents integer,
  p_method text default 'other',
  p_note text default null,
  p_provider_event_id text default null
)
returns uuid
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_id uuid;
begin
  if p_turns is null or p_turns <= 0 then
    raise exception 'a top-up must add at least one turn' using errcode = '22023';
  end if;

  insert into public.plan_turn_topups
    (user_id, turns, amount_cents, method, note, provider_event_id)
  values
    (p_user_id, p_turns, p_amount_cents, p_method, p_note, p_provider_event_id)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.grant_turn_topup(uuid, integer, integer, text, text, text)
  from public, anon, authenticated;
grant execute on function public.grant_turn_topup(uuid, integer, integer, text, text, text)
  to service_role;

create or replace function public.consume_turn_topup(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_id uuid;
begin
  if p_user_id is null then
    return false;
  end if;

  select id into v_id
    from public.plan_turn_topups
   where user_id = p_user_id
     and consumed < turns
   order by created_at, id
   limit 1
   for update skip locked;

  if v_id is null then
    return false;
  end if;

  update public.plan_turn_topups
     set consumed = consumed + 1
   where id = v_id;

  return true;
end;
$$;

revoke all on function public.consume_turn_topup(uuid) from public, anon, authenticated;
grant execute on function public.consume_turn_topup(uuid) to service_role;

create or replace function public.restore_turn_topup(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_id uuid;
begin
  if p_user_id is null then
    return false;
  end if;

  select id into v_id
    from public.plan_turn_topups
   where user_id = p_user_id
     and consumed > 0
   order by created_at desc, id desc
   limit 1
   for update;

  if v_id is null then
    return false;
  end if;

  update public.plan_turn_topups
     set consumed = consumed - 1
   where id = v_id;

  return true;
end;
$$;

revoke all on function public.restore_turn_topup(uuid) from public, anon, authenticated;
grant execute on function public.restore_turn_topup(uuid) to service_role;

create or replace function public.turn_topup_balance(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce(sum(turns - consumed), 0)::integer
    from public.plan_turn_topups
   where user_id = p_user_id;
$$;

revoke all on function public.turn_topup_balance(uuid) from public, anon, authenticated;
grant execute on function public.turn_topup_balance(uuid) to service_role;

-- A released turn must know whether it spent a top-up.
alter table public.usage_events add column if not exists topup boolean not null default false;

create or replace function public.release_usage(p_event_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_action text;
  v_owner uuid;
  v_topup boolean;
begin
  select action_key, user_id, topup
    into v_action, v_owner, v_topup
    from public.usage_events
   where id = p_event_id;

  if not found then
    return false;
  end if;

  if p_user_id is not null and v_owner is distinct from p_user_id then
    return false;
  end if;

  delete from public.usage_events where id = p_event_id;

  if v_topup and v_action = 'chat.agent.turn' and v_owner is not null then
    perform public.restore_turn_topup(v_owner);
  end if;

  return true;
end;
$$;

revoke all on function public.release_usage(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_usage(uuid, uuid) to service_role;

-- ------------------------------------------------------------
-- record_usage: check every window of the action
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

  if v_limit.secondary_window is not null then
    v_secondary_cap := case
      when v_plan = 'pro' then v_limit.secondary_pro_cap
      when v_plan = 'visitor' then v_limit.secondary_visitor_cap
      else v_limit.secondary_free_cap
    end;
    v_secondary_start := private.window_start(v_limit.secondary_window);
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
      v_primary_used := private.usage_count(
        p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_primary_start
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
      v_primary_used := private.usage_count(
        p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_primary_start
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

  v_primary_used := private.usage_count(
    p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_primary_start
  );

  if v_limit.secondary_window is not null then
    v_secondary_used := private.usage_count(
      p_action_key, p_user_id, v_visitor_key, v_ip_hash, v_secondary_start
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
-- The counter read mirrors both windows and the top-up balance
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
      v_used := private.usage_count(
        v_row.key, p_user_id, null, null, private.window_start(v_row.window)
      );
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
        v_secondary_used := private.usage_count(
          v_row.key, p_user_id, null, null, private.window_start(v_row.secondary_window)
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
-- Two MCP caps instead of one pool
-- ------------------------------------------------------------

insert into public.plan_limits (key, label_ar, free_cap, pro_cap, visitor_cap, sort_order)
values
  ('mcp_inbound_apps', 'تطبيقات MCP الواردة', 1, 10, 0, 111),
  ('mcp_outbound_apps', 'تطبيقات MCP الصادرة', 1, 10, 0, 112)
on conflict (key) do update
   set label_ar = excluded.label_ar,
       free_cap = excluded.free_cap,
       pro_cap = excluded.pro_cap,
       visitor_cap = excluded.visitor_cap,
       sort_order = excluded.sort_order,
       updated_at = now();

-- The combined row stays as a compatibility branch in `owned_item_count`; no
-- new connection is checked against it, so its caps are wide open.
update public.plan_limits
   set free_cap = 2147483647,
       pro_cap = 2147483647,
       label_ar = 'تطبيقات MCP المتصلة'
 where key = 'mcp_connected_apps';

create or replace function private.owned_item_count(p_user_id uuid, p_item text)
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_count integer;
begin
  case p_item
    when 'habits' then
      select count(*)::integer into v_count
        from public.habits
       where user_id = p_user_id and deleted_at is null;
    when 'expenses' then
      select count(*)::integer into v_count
        from public.expenses
       where user_id = p_user_id and deleted_at is null;
    when 'expense_categories' then
      select count(*)::integer into v_count
        from public.categories
       where user_id = p_user_id and deleted_at is null;
    when 'budgets' then
      select count(*)::integer into v_count
        from public.budgets
       where user_id = p_user_id and deleted_at is null;
    when 'short_links' then
      select count(*)::integer into v_count
        from public.short_links
       where user_id = p_user_id and deleted_at is null;
    when 'community_drafts' then
      select count(*)::integer into v_count
        from public.posts
       where author_id = p_user_id
         and deleted_at is null
         and status in ('draft', 'scheduled');
    when 'community_published' then
      select count(*)::integer into v_count
        from public.posts
       where author_id = p_user_id and deleted_at is null and status = 'published';
    when 'community_tags' then
      select count(*)::integer into v_count
        from public.community_tags
       where user_id = p_user_id;
    when 'community_categories' then
      select count(*)::integer into v_count
        from public.community_categories
       where user_id = p_user_id;
    when 'quran_bookmarks' then
      select count(*)::integer into v_count
        from public.quran_bookmarks
       where user_id = p_user_id and deleted_at is null;
    when 'notes' then
      select count(*)::integer into v_count
        from public.notes
       where user_id = p_user_id and deleted_at is null;
    when 'mcp_inbound_apps' then
      -- One grant may hold an access and a refresh row for the same app, so the
      -- inbound half counts the app, not the token.
      select count(distinct t.client_id)::integer into v_count
        from public.mcp_oauth_tokens t
       where t.user_id = p_user_id
         and t.revoked_at is null
         and t.expires_at > now();
    when 'mcp_outbound_apps' then
      select count(*)::integer into v_count
        from public.mcp_connections c
       where c.user_id = p_user_id and c.status <> 'revoked';
    when 'mcp_connected_apps' then
      -- Compatibility branch: the old combined pool is no longer capped.
      select count(distinct t.client_id)::integer into v_count
        from public.mcp_oauth_tokens t
       where t.user_id = p_user_id
         and t.revoked_at is null
         and t.expires_at > now();
      select v_count + coalesce(count(*), 0)::integer into v_count
        from public.mcp_connections c
       where c.user_id = p_user_id
         and c.status <> 'revoked';
    when 'chat_groups' then
      select count(*)::integer into v_count
        from public.chat_conversations c
       where c.created_by = p_user_id
         and c.kind = 'group'
         and not exists (
           select 1
             from public.chat_participants p
            where p.conversation_id = c.id
              and p.user_id = p_user_id
              and p.status = 'left'
         );
    when 'memories' then
      select count(*)::integer into v_count
        from public.agent_memories
       where user_id = p_user_id and deleted_at is null;
    when 'chat_assistant_threads' then
      select count(*)::integer into v_count
        from public.chat_conversations c
       where c.created_by = p_user_id
         and c.kind = 'agent'
         and c.specialist_key is not null
         and c.archived_at is null;
    else
      raise exception 'unknown owned item: %', p_item using errcode = '22023';
  end case;

  return v_count;
end;
$$;

revoke all on function private.owned_item_count(uuid, text) from public, anon, authenticated;

-- The outbound cap trigger must name the new key; a connection no longer spends
-- the old combined pool. The predicate function keeps the old branch so an
-- earlier trigger definition cannot break on a row left from a previous deploy.
create or replace function private.owned_item_is_active(p_item text, p_row jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_row is null then false
    when p_item = 'community_published' then
      (p_row ->> 'deleted_at') is null and (p_row ->> 'status') = 'published'
    when p_item = 'community_drafts' then
      (p_row ->> 'deleted_at') is null
      and (p_row ->> 'status') in ('draft', 'scheduled')
    when p_item in ('community_tags', 'community_categories') then true
    when p_item = 'chat_groups' then (p_row ->> 'kind') = 'group'
    when p_item in ('mcp_connected_apps', 'mcp_outbound_apps') then
      (p_row ->> 'status') is distinct from 'revoked'
    else (p_row ->> 'deleted_at') is null
  end
$$;

revoke all on function private.owned_item_is_active(text, jsonb)
  from public, anon, authenticated;

drop trigger if exists enforce_plan_cap on public.mcp_connections;
create trigger enforce_plan_cap
  before insert or update on public.mcp_connections
  for each row execute function private.enforce_owned_item_cap('mcp_outbound_apps', 'user_id');

-- ------------------------------------------------------------
-- The composer reads the binding window plus the top-up balance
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

  select count(*)::integer into v_day_used
    from public.usage_events e
   where e.action_key = 'chat.agent.turn'
     and e.user_id = p_user_id
     and e.created_at >= private.damascus_day_start();

  select count(*)::integer into v_month_used
    from public.usage_events e
   where e.action_key = 'chat.agent.turn'
     and e.user_id = p_user_id
     and e.created_at >= private.window_start('monthly');

  select s.chat_agent_project_daily_turns into v_project_limit
    from public.app_settings s where s.id;

  return query
    select v_plan,
           -- Every event is in both windows, so the month is a superset of the
           -- day inside it. The larger count against the larger cap is the one
           -- that tells the composer whether a turn can start at all.
           greatest(v_day_used, v_month_used),
           greatest(coalesce(v_day_cap, 0), coalesce(v_month_cap, 0)) + coalesce(v_topups, 0),
           coalesce(v_project_limit, 0),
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
