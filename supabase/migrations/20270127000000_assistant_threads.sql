-- ============================================================
-- Many assistant threads: titled, keyed, archived and capped (#2008)
--
-- The first release gave a member exactly one `kind = 'agent'` conversation.
-- `private.enforce_one_agent_thread` (#890) held that line because two opens
-- could both read "none" and both insert. This file keeps the race arbitration
-- but moves the boundary: one *general* thread (a null `specialist_key`) and
-- as many named specialist threads as the plan allows.
--
-- 1. `specialist_key text` is nullable with no foreign key: the catalogue is
--    code (ADR-0232), and a retired key stays in that catalogue, so a live
--    thread always resolves without a snapshot column on the row.
-- 2. `archived_at timestamptz` is a column, never a delete. Messages,
--    attachments, actions and report evidence stay; unpacking a thread is one
--    `update ... set archived_at = null`, so a restore cannot make a second row.
-- 3. A partial unique index replaces the trigger: the loser of two concurrent
--    general opens still gets the `23505` the repository already maps, while a
--    specialist thread has no uniqueness rule at all. Rows duplicated before
--    #890 existed are archived rather than deleted, so the index can be built
--    without losing a thread.
-- 4. A `before insert` cap of 20 live specialist threads on Free and 200 on
--    Pro reads the same `plan_limits` row `/account/plan` draws. The per-member
--    advisory lock is taken before the count, so two inserts racing for the
--    last slot cannot both win. The refusal uses `CH001` with the cap in
--    `detail` and `hint`, the shape `private.enforce_chat_thread_size` uses.
-- 5. The live list drops archived rows and projects `specialist_key`; only the
--    general thread is pinned first, so a specialist thread is ordered with
--    everybody else by recency. The badge stops counting archived rows too.
--
-- Rollback:
--   -- restore public.list_chat_threads(integer, timestamptz, uuid) and
--   -- public.chat_unread_count() from 20261229000000_chat_list_cursor.sql first
--   drop trigger if exists trg_chat_agent_thread_cap on public.chat_conversations;
--   drop function if exists private.enforce_chat_agent_thread_cap();
--   drop index if exists public.chat_agent_general_thread_idx;
--   drop index if exists public.idx_chat_agent_threads_live;
--   drop index if exists public.idx_chat_agent_threads_archived;
--   alter table public.chat_conversations
--     drop column if exists archived_at,
--     drop column if exists specialist_key;
--   delete from public.plan_limits where key = 'chat_assistant_threads';
--   -- restore private.owned_item_count(uuid, text) from 20270119000000_agent_memory_cap.sql
-- ============================================================

-- The cap is a product number, like every other owned item. The label is drawn
-- by /account/plan's generic meter, so the row needs a branch in
-- `private.owned_item_count` below or that page fails for every account.
insert into public.plan_limits (key, label_ar, free_cap, pro_cap, sort_order)
values ('chat_assistant_threads', 'محادثات المختصين', 20, 200, 140)
on conflict (key) do update
   set label_ar = excluded.label_ar,
       free_cap = excluded.free_cap,
       pro_cap = excluded.pro_cap,
       sort_order = excluded.sort_order,
       updated_at = now();

-- ------------------------------------------------------------
-- The count the plan page reads, with the one new branch
-- ------------------------------------------------------------

-- One switch, so the whole body is replaced: a `plan_limits` key without a
-- branch raises `22023` in `get_owned_item_states` and breaks every account's
-- plan page. This is the 20270119000000 body plus the live-thread case. A
-- general thread is outside the count (it must never be counted out of
-- existence) and an archived one has freed its slot.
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

-- ------------------------------------------------------------
-- The columns
-- ------------------------------------------------------------

alter table public.chat_conversations
  add column if not exists specialist_key text
    check (specialist_key is null or char_length(specialist_key) between 1 and 80),
  add column if not exists archived_at timestamptz;

comment on column public.chat_conversations.specialist_key is
  'A catalogue key (ADR-0232); null is the member''s one general assistant thread.';
comment on column public.chat_conversations.archived_at is
  'Archive is a column: the thread and all its rows stay and a restore only clears this.';

-- #890 refused to use an index because duplicates from before the trigger
-- would have made it fail. Archiving all but the oldest general thread is the
-- exit those rows never had: nothing is deleted, and the one the member was
-- reading stays live. Archive alone does not clear the index: its predicate
-- covers archived rows too (one general thread for the member's whole life),
-- so the archived duplicates also get a key and leave the general thread's
-- index. There is no backfill for a normal database - a no-op update when
-- there are no duplicates.
with duplicates as (
  select id,
         row_number() over (
           partition by created_by
           order by created_at, id
         ) as position
    from public.chat_conversations
   where kind = 'agent'
     and specialist_key is null
)
update public.chat_conversations c
   set archived_at = coalesce(c.archived_at, now()),
       specialist_key = 'legacy-general-' || c.id::text
  from duplicates d
 where c.id = d.id
   and d.position > 1;

-- The database arbitrates two concurrent general opens. A single partial index
-- replaces `private.enforce_one_agent_thread`; the loser still sees `23505`,
-- which the repository maps to `AgentThreadExistsError`.
create unique index if not exists chat_agent_general_thread_idx
  on public.chat_conversations (created_by)
 where kind = 'agent' and specialist_key is null;

-- Two reads the surfaces need: live specialist threads by recency and archived
-- ones by the day they were put away. General uniqueness is the index above.
create index if not exists idx_chat_agent_threads_live
  on public.chat_conversations (created_by, last_message_at desc nulls last, id desc)
 where kind = 'agent' and archived_at is null;

create index if not exists idx_chat_agent_threads_archived
  on public.chat_conversations (created_by, archived_at desc, id desc)
 where kind = 'agent' and archived_at is not null;

-- @safety-replace: trg_chat_conversations_one_agent_thread -> chat_agent_general_thread_idx (ADR-0113)
drop trigger if exists trg_chat_conversations_one_agent_thread on public.chat_conversations;
-- @safety-replace: private.enforce_one_agent_thread() -> chat_agent_general_thread_idx (ADR-0113)
drop function if exists private.enforce_one_agent_thread();

-- ------------------------------------------------------------
-- The cap, checked under the same per-member lock the old trigger took
-- ------------------------------------------------------------

create or replace function private.enforce_chat_agent_thread_cap()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_plan text;
  v_cap  integer;
  v_live integer;
begin
  -- The general thread is exempt: it is the product's front door, and the
  -- partial index above already keeps it to one row.
  if new.kind <> 'agent' or new.specialist_key is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('chat:agent-threads:' || new.created_by::text, 0)
  );

  -- `chat_agent_allowance` is the one place that knows the Admin exemption and
  -- a live Pro activation; the semaphore in 20270126000000 reads it too.
  select plan into v_plan from public.chat_agent_allowance(new.created_by);
  select case when v_plan = 'pro' then pro_cap else free_cap end
    into v_cap
    from public.plan_limits
   where key = 'chat_assistant_threads';
  v_cap := coalesce(v_cap, 20);

  select count(*)::integer into v_live
    from public.chat_conversations c
   where c.created_by = new.created_by
     and c.kind = 'agent'
     and c.specialist_key is not null
     and c.archived_at is null;

  if v_live + 1 > v_cap then
    -- `detail` is the number the client reads; `hint` gives the exit. Both
    -- carry it, the shape `private.enforce_chat_thread_size` uses for CH001.
    raise exception using
      errcode = 'CH001',
      message = 'assistant thread cap reached',
      detail = v_cap::text,
      hint = 'archive a live thread to free a slot; the cap is ' || v_cap::text;
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_agent_thread_cap() from public, anon, authenticated;

drop trigger if exists trg_chat_agent_thread_cap on public.chat_conversations;
create trigger trg_chat_agent_thread_cap
  before insert on public.chat_conversations
  for each row execute function private.enforce_chat_agent_thread_cap();

-- ------------------------------------------------------------
-- The live read: archived threads are out, specialist keys are projected
-- ------------------------------------------------------------

-- Same signature as 20261229000000_chat_list_cursor.sql plus one column: the
-- service puts `specialistKey` on every row so the turn and the list need no
-- second read. Archiving hides the row here rather than deleting it, and the
-- badge below follows the same rule.
create or replace function public.chat_unread_count()
returns integer
language sql
stable
security invoker
set search_path = 'public'
as $$
  select coalesce(sum(per_thread), 0)::integer
  from (
    select coalesce((
      select count(*)::integer
        from public.chat_messages m
       where m.conversation_id = me.conversation_id
         and m.deleted_at is null
         and m.sender_id is distinct from me.user_id
         and (me.last_read_at is null or m.created_at > me.last_read_at)
    ), 0) as per_thread
    from public.chat_participants me
    join public.chat_conversations c on c.id = me.conversation_id
   where me.user_id = (select auth.uid())
     and me.status in ('requested', 'invited', 'active', 'declined')
     and c.archived_at is null
  ) unread;
$$;

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

drop function if exists public.list_chat_threads(integer, timestamptz, uuid);

create function public.list_chat_threads(
  p_limit integer default 50,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  kind text,
  title text,
  specialist_key text,
  status text,
  created_at timestamptz,
  last_message_at timestamptz,
  unread_count integer,
  open_actions integer,
  last_message_body text,
  last_message_sender_kind text,
  last_message_created_at timestamptz,
  last_message_has_attachments boolean,
  counterpart_id uuid,
  my_status text,
  my_role text,
  my_last_read_at timestamptz
)
language sql
stable
security invoker
set search_path = 'public'
as $$
  select
    c.id,
    c.kind,
    c.title,
    c.specialist_key,
    c.status,
    c.created_at,
    c.last_message_at,
    coalesce((
      select count(*)::integer
        from public.chat_messages m
       where m.conversation_id = c.id
         and m.deleted_at is null
         and m.sender_id is distinct from me.user_id
         and (me.last_read_at is null or m.created_at > me.last_read_at)
    ), 0),
    coalesce((
      select count(*)::integer
        from public.chat_agent_actions a
       where a.conversation_id = c.id
         and a.status = 'proposed'
    ), 0),
    last.body,
    last.sender_kind,
    last.created_at,
    exists (select 1 from public.chat_attachments a where a.message_id = last.id),
    other.user_id,
    me.status,
    me.role,
    me.last_read_at
  from public.chat_participants me
  join public.chat_conversations c on c.id = me.conversation_id
  left join lateral (
    select p.user_id
      from public.chat_participants p
     where p.conversation_id = c.id
       and p.user_id <> me.user_id
     order by p.created_at
     limit 1
  ) other on true
  left join lateral (
    select m.id, m.body, m.sender_kind, m.created_at
      from public.chat_messages m
     where m.conversation_id = c.id
       and m.deleted_at is null
     order by m.created_at desc
     limit 1
  ) last on true
  where me.user_id = (select auth.uid())
    and me.status in ('requested', 'invited', 'active', 'declined')
    and c.archived_at is null
    and (
      p_before is null
      or (
        -- Only the pinned general row is outside the keyset; a specialist
        -- thread is ordered with everybody else by recency.
        not (c.kind = 'agent' and c.specialist_key is null)
        and (coalesce(c.last_message_at, '-infinity'::timestamptz), c.id)
            < (p_before, coalesce(p_before_id, '00000000-0000-0000-0000-000000000000'::uuid))
      )
    )
  order by (c.kind = 'agent' and c.specialist_key is null) desc,
           coalesce(c.last_message_at, '-infinity'::timestamptz) desc,
           c.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 2000);
$$;

revoke all on function public.list_chat_threads(integer, timestamptz, uuid) from public, anon;
grant execute on function public.list_chat_threads(integer, timestamptz, uuid) to authenticated;
