-- ============================================================
-- The fact store gets the same bounded contract as notes and links (#1936)
--
-- A settled assistant turn offers up to three facts, and nothing capped how
-- many could accumulate: `plan_limits` had no `memories` key and the page read
-- the member's whole store. This file adds the four halves of the contract:
--
-- 1. **A plan cap.** `memories` joins `plan_limits` (50 Free / 500 Pro) and
--    `private.owned_item_count`, so the create-time trigger that guards every
--    other capped item refuses the fact over the ceiling. `/account/plan`
--    therefore draws one more meter without a new code path.
-- 2. **An overflow that keeps the recent exchange.** `agent_memory_make_room`
--    soft-deletes the oldest account and product facts, and their vectors, when
--    the store is full. Thread facts are never rolled: they expire with their
--    conversation, and a member's thread history is not what makes the store
--    grow without their asking. This runs on the write path before the retry,
--    so an automatic extraction writes a new fact rather than silently losing
--    it; the trigger remains the authority and still refuses a direct insert
--    past the cap. No `pinned` column is added here: the export and the page
--    give the member a copy and a delete button, and a pin without a control
--    the member can reach would be a promise rather than an opt-out.
-- 3. **A paged read.** `agent_memory_page` keysets on `(created_at, id)` and
--    answers one row past the requested page, which is the cursor's evidence
--    that another page exists. The page asks for 50 and loads more on demand.
-- 4. **An indexed duplicate answer.** `fact_key` is a stored generated column
--    over the six unique-index columns, and `agent_memory_find_duplicate`
--    answers from its partial unique index in one read. PostgREST cannot
--    express `lower(btrim(text))`, so the lookup is a function; the list is no
--    longer read on the insert path.
--
-- RLS is unchanged: both read functions are security invoker, so a member is
-- still bounded by the owner-only policies, and the service-role writer still
-- names `p_user_id` explicitly. `agent_memory_make_room` checks `auth.uid()`
-- before acting as definer, because it has to delete vectors the member cannot
-- write directly.
--
-- Rollback:
--   drop trigger if exists enforce_plan_cap on public.agent_memories;
--   drop function if exists public.agent_memory_make_room(uuid, integer);
--   drop function if exists public.agent_memory_page(uuid, timestamptz, uuid, integer);
--   drop function if exists public.agent_memory_find_duplicate(uuid, text, text, uuid, text, text);
--   drop index if exists public.uq_agent_memories_fact_key;
--   alter table public.agent_memories drop column if exists fact_key;
--   drop function if exists private.agent_memory_fact_key(uuid, text, text, uuid, text, text);
--   delete from public.plan_limits where key = 'memories';
--   -- and restore private.owned_item_count from 20261030120000
-- ============================================================

-- The cap is a product number, like every other owned item. 50 / 500 follows
-- the notes and links shape; the page size below is deliberately the same as
-- the Free cap so one page holds a new Free member's whole store.
insert into public.plan_limits (key, label_ar, free_cap, pro_cap, sort_order)
values ('memories', 'المحفوظات', 50, 500, 130)
on conflict (key) do update
   set label_ar = excluded.label_ar,
       free_cap = excluded.free_cap,
       pro_cap = excluded.pro_cap,
       sort_order = excluded.sort_order,
       updated_at = now();

-- ------------------------------------------------------------
-- The count the trigger and /account/plan both read
-- ------------------------------------------------------------

-- The whole function is replaced because it is one switch: a new key with no
-- branch raises `22023` in get_owned_item_states and fails the plan page for
-- every account. The 20261114110000 body plus the memories case.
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
      -- No tombstone column: the row is the slot.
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
    when 'mcp_connected_apps' then
      -- One grant may hold an access and a refresh row for the same app, so the
      -- inbound half counts the app, not the token.
      select count(distinct t.client_id)::integer into v_count
        from public.mcp_oauth_tokens t
       where t.user_id = p_user_id
         and t.revoked_at is null
         and t.expires_at > now();

      -- The outbound half is the same pool (ADR-0155).
      select v_count + coalesce(count(*), 0)::integer into v_count
        from public.mcp_connections c
       where c.user_id = p_user_id
         and c.status <> 'revoked';
    when 'chat_groups' then
      -- Created by the member, and their own roster row is not `left`: leaving
      -- is the exit that frees a group slot, because nothing is hard-deleted.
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
    else
      raise exception 'unknown owned item: %', p_item using errcode = '22023';
  end case;

  return v_count;
end;
$$;

revoke all on function private.owned_item_count(uuid, text) from public, anon, authenticated;

-- The same trigger every other capped owned table uses. A live row keeps its
-- slot on update, so grandfathered facts survive a plan lapse.
drop trigger if exists enforce_plan_cap on public.agent_memories;
create trigger enforce_plan_cap
  before insert or update on public.agent_memories
  for each row execute function private.enforce_owned_item_cap('memories', 'user_id');

-- ------------------------------------------------------------
-- The key that answers "already saved?" in one read
-- ------------------------------------------------------------

-- Six columns, one length-prefixed string, one hash. `md5` and `lower` are
-- immutable, which a stored generated column requires; the length prefix keeps
-- a product named "a|b" from colliding with one named "a" in another column.
-- The function is the single expression: the column and the lookup both call
-- it, so the key cannot drift between write and read.
create or replace function private.agent_memory_fact_key(
  p_user_id uuid,
  p_scope text,
  p_product text,
  p_thread_id uuid,
  p_kind text,
  p_text text
)
returns text
language sql
immutable
set search_path = 'public'
as $$
  select md5(
    p_user_id::text || '|'
    || coalesce(p_scope, '') || '|'
    || length(coalesce(p_product, ''))::text || ':' || coalesce(p_product, '') || '|'
    || coalesce(p_thread_id::text, '-') || '|'
    || coalesce(p_kind, '') || '|'
    || lower(btrim(p_text))
  )
$$;

revoke all on function private.agent_memory_fact_key(uuid, text, text, uuid, text, text)
  from public, anon;
-- The two invoker functions below call it on the member's own session.
grant execute on function private.agent_memory_fact_key(uuid, text, text, uuid, text, text)
  to authenticated, service_role;

alter table public.agent_memories
  add column if not exists fact_key text generated always as (
    private.agent_memory_fact_key(user_id, scope, product, thread_id, kind, text)
  ) stored;

comment on column public.agent_memories.fact_key is
  'The six columns of uq_agent_memories_active_fact in one immutable key, so the duplicate answer is an indexed equality read.';

-- Same guard as the old expression index, but PostgREST can name it with
-- `.eq('fact_key', ...)` instead of listing the member's whole store.
drop index if exists public.uq_agent_memories_fact_key;
create unique index uq_agent_memories_fact_key
  on public.agent_memories (user_id, fact_key)
  where deleted_at is null;

-- The lookup is a function because PostgREST cannot express lower(btrim(text)).
-- Security invoker keeps RLS as the boundary for a member; the service-role
-- extraction writer still passes the member explicitly.
create or replace function public.agent_memory_find_duplicate(
  p_user_id uuid,
  p_scope text,
  p_product text,
  p_thread_id uuid,
  p_kind text,
  p_text text
)
returns jsonb
language sql
stable
security invoker
set search_path = 'public'
as $$
  select to_jsonb(m)
    from public.agent_memories m
   where m.user_id = p_user_id
     and m.deleted_at is null
     and m.fact_key = private.agent_memory_fact_key(
       p_user_id, p_scope, p_product, p_thread_id, p_kind, p_text
     )
   limit 1
$$;

comment on function public.agent_memory_find_duplicate(uuid, text, text, uuid, text, text) is
  'The live row for a repeated fact, found through the fact_key index rather than by listing the member''s store.';

revoke all on function public.agent_memory_find_duplicate(uuid, text, text, uuid, text, text)
  from public, anon;
grant execute on function public.agent_memory_find_duplicate(uuid, text, text, uuid, text, text)
  to authenticated, service_role;

-- ------------------------------------------------------------
-- One bounded page, keyset on (created_at, id)
-- ------------------------------------------------------------

-- One row past the requested limit is returned on purpose: the repository
-- turns it into the next cursor and never sends it to the page. Both a plain
-- `created_at` cursor and an id tie-breaker are needed because several facts
-- written in one extraction batch share a timestamp.
create or replace function public.agent_memory_page(
  p_user_id uuid,
  p_before timestamptz,
  p_before_id uuid,
  p_limit integer
)
returns setof public.agent_memories
language sql
stable
security invoker
set search_path = 'public'
as $$
  select m.*
    from public.agent_memories m
   where m.user_id = p_user_id
     and m.deleted_at is null
     and (
       p_before is null
       or (m.created_at, m.id) < (p_before, p_before_id)
     )
   order by m.created_at desc, m.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 101)
$$;

comment on function public.agent_memory_page(uuid, timestamptz, uuid, integer) is
  'At most p_limit + 1 live facts of one member, newest first, strictly before the (created_at, id) cursor.';

revoke all on function public.agent_memory_page(uuid, timestamptz, uuid, integer)
  from public, anon;
grant execute on function public.agent_memory_page(uuid, timestamptz, uuid, integer)
  to authenticated, service_role;

-- ------------------------------------------------------------
-- Overflow: roll the oldest account and product facts
-- ------------------------------------------------------------

-- Called by the write path after a cap refusal and before the one retry. The
-- cap trigger stays the authority: a direct insert at the ceiling still raises
-- PL001, and this function only frees exactly the slots the incoming facts
-- need. Thread facts are excluded — they belong to a conversation, not to the
-- account's long-term memory, and are removed with that conversation.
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

  select w.plan into v_plan from private.plan_window(p_user_id) w;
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

comment on function public.agent_memory_make_room(uuid, integer) is
  'Soft-deletes the oldest non-thread facts, and their vectors, to free exactly p_incoming slots under the member''s memory cap. Answers how many facts rolled off.';

revoke all on function public.agent_memory_make_room(uuid, integer) from public, anon;
grant execute on function public.agent_memory_make_room(uuid, integer) to authenticated, service_role;
