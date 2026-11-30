-- ============================================================
-- The assistant's project meter was reading the ceiling as usage
--
-- `20270205000000_pricing_windows_and_topups.sql` rewrote
-- `chat_agent_allowance` for the two member windows and top-ups, but it
-- returned `coalesce(v_project_limit, 0)` for BOTH `project_used` and
-- `project_limit`. The composer takes the smaller of the member's and the
-- project's remaining turns, so the project wall always read zero and every
-- member was told "0 of 30" / "0 of 300" from their first turn, whichever
-- plan they held.
--
-- This restores the count the project-cap trigger itself uses: every
-- `chat.agent.turn` ledger row written since Damascus midnight, across all
-- members. The member's two windows and the top-up balance are unchanged.
--
-- Rollback: restore the `20270205000000_pricing_windows_and_topups.sql` body.
-- ============================================================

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

  -- The same count the project-cap trigger guards, not the cap itself: a
  -- member's remaining turns are the smaller of their own window and this one.
  select count(*)::integer into v_project_used
    from public.usage_events e
   where e.action_key = 'chat.agent.turn'
     and e.created_at >= private.damascus_day_start();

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
  'The assistant''s two meters for an account: the member''s binding window and the project''s real day count (ADR-0113).';
