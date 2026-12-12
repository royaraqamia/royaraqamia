-- ============================================================
-- agent_memory_make_room asks the plan resolver that still exists
--
-- 20261029120000_plans_cap_items_and_count_actions replaced
-- `private.plan_window(uuid)` with `private.effective_plan(uuid)` and dropped
-- the old function. `agent_memory_make_room`, added later, still called
-- `private.plan_window`; PL/pgSQL resolves a call at execution, so the
-- definition applied cleanly and the first call would answer 42883. The plan
-- text is all it read from the window, so only the call changes.
--
-- Found by the pgTAP suite on the replayed stack (#2445): the memory-cap test
-- is the first caller, and the project would fail the same way.
--
-- Rollback: recreate the body from 20270119000000_agent_memory_cap.sql.
-- ============================================================

create or replace function public.agent_memory_make_room(
  p_user_id uuid,
  p_incoming integer default 1
)
returns integer
language plpgsql
security definer
set search_path = 'public'
as $fn$
declare
  v_plan text;
  v_cap integer;
  v_live integer;
  v_roll integer;
  v_rolled integer := 0;
begin
  if p_user_id is null then
    raise exception 'a member is required' using errcode = '22023';
  end if;

  -- The service-role extraction writer has no auth.uid(); a member may only
  -- make room in their own store.
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if coalesce(p_incoming, 0) < 1 then
    return 0;
  end if;

  -- Same lock key as assert_owned_item_cap: two facts written in parallel
  -- cannot both count the same free slot before rolling.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':memories', 0));

  if exists (select 1 from public.users u where u.id = p_user_id and u.is_admin) then
    return 0;
  end if;

  v_plan := private.effective_plan(p_user_id);
  select case when v_plan = 'pro' then l.pro_cap else l.free_cap end
    into v_cap
    from public.plan_limits l
   where l.key = 'memories';

  if v_cap is null then
    return 0;
  end if;

  select count(*)::integer into v_live
    from public.agent_memories
   where user_id = p_user_id and deleted_at is null;

  v_roll := greatest(v_live + p_incoming - v_cap, 0);
  if v_roll = 0 then
    return 0;
  end if;

  -- One transaction: a vector cannot outlive the fact it describes (ADR-0182
  -- decision 6), so the delete and the tombstone must move together.
  with victims as (
    select id
      from public.agent_memories
     where user_id = p_user_id
       and deleted_at is null
       and scope <> 'thread'
     order by created_at asc, id asc
     limit v_roll
       for update
  ), removed_vectors as (
    delete from public.agent_memory_embeddings_1024 e
      using victims v
     where e.memory_id = v.id
  )
  update public.agent_memories m
     set deleted_at = now()
    from victims v
   where m.id = v.id;

  get diagnostics v_rolled = row_count;
  return v_rolled;
end;
$fn$;
