-- Every listed chat has a message; the assistant's general thread is many
-- chats, like a specialist's; no empty row survives a cleanup.
--
-- A chat begins with its first message (ADR-0113's amendment): the draft POST
-- creates the conversation in the same request as the question, so a draft that
-- is never sent writes nothing. This migration removes the rows that earlier
-- flows left behind and makes both list reads refuse any row without a message,
-- so the Chats tab, the archive and the cap agree at every breakpoint.
--
-- Rollback: recreate chat_agent_general_thread_idx and restore the two list
-- functions and the cap trigger from 20270127000000 / 20270208000000. Deleted
-- empty rows cannot be restored; they carried no messages or actions.

-- Many general chats are now the product's front door, not one row per member.
-- @safety-replace: public.chat_agent_general_thread_idx -> public.list_chat_threads() (ADR-0242)
drop index if exists public.chat_agent_general_thread_idx;

-- Pending requests are state, not an empty chat: they stay. Everything else
-- with no message and no dependent work has no user-visible history to keep.
delete from public.chat_conversations c
where c.status <> 'requested'
  and not exists (
    select 1 from public.chat_messages m
    where m.conversation_id = c.id and m.deleted_at is null
  )
  and not exists (
    select 1 from public.chat_agent_actions a where a.conversation_id = c.id
  )
  and not exists (
    select 1 from public.agent_turns t where t.conversation_id = c.id
  )
  and not exists (
    select 1 from public.chat_visual_renders v where v.conversation_id = c.id
  )
  and not exists (
    select 1 from public.agent_memories am where am.thread_id = c.id
  );

-- The cap counts chats a member can actually return to. Empty rows and pending
-- requests do not take a slot, and the general assistant no longer gets a free
-- pass: its chats are grouped in the same inbox as every specialist's.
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
  if new.kind <> 'agent' or new.status <> 'active' then
    return new;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('chat:agent-threads:' || new.created_by::text, 0)
  );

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
     and c.archived_at is null
     and exists (
       select 1 from public.chat_messages m
       where m.conversation_id = c.id and m.deleted_at is null
     );

  if v_live + 1 > v_cap then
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

-- Both reads use the same predicate: a row with no visible message is not a
-- chat, wherever it came from and whichever surface asks for it.
create or replace function public.list_chat_threads(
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
      c.status = 'requested'
      or exists (
        select 1 from public.chat_messages m
        where m.conversation_id = c.id and m.deleted_at is null
      )
    )
    and (
      p_before is null
      or not (c.kind = 'agent' and c.specialist_key is null)
         and (coalesce(c.last_message_at, '-infinity'::timestamptz), c.id)
             < (p_before, coalesce(p_before_id, '00000000-0000-0000-0000-000000000000'::uuid))
    )
  order by coalesce(c.last_message_at, '-infinity'::timestamptz) desc,
           c.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 2000);
$$;

revoke all on function public.list_chat_threads(integer, timestamptz, uuid) from public, anon;
grant execute on function public.list_chat_threads(integer, timestamptz, uuid) to authenticated;

create or replace function public.list_archived_chat_threads(
  p_limit integer default 100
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
    and c.archived_at is not null
    and exists (
      select 1 from public.chat_messages m
      where m.conversation_id = c.id and m.deleted_at is null
    )
  order by c.archived_at desc, c.id desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

revoke all on function public.list_archived_chat_threads(integer) from public, anon;
grant execute on function public.list_archived_chat_threads(integer) to authenticated;
