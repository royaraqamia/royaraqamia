-- ============================================================
-- The remaining unread readers use the bounded index range (#2550)
--
-- #2393 / #2547 moved the Chats badge, the thread list and the set-based
-- helper off the old correlated count, but three readers kept the correlated
-- `count(*)` over `chat_messages` with the watermark in a `Filter`:
-- `get_chat_thread()` (the open thread header), `list_archived_chat_threads()`
-- (the archive list) and the legacy `chat_unread_count()` RPC. Every call read
-- the thread's messages even when nothing was unread.
--
-- Each reader now counts in one LATERAL aggregate whose `conversation_id` and
-- `created_at > coalesce(last_read_at, '-infinity')` are index conditions on
-- `idx_chat_messages_unread (conversation_id, created_at) WHERE deleted_at IS
-- NULL`, the same shape `chat_unread_totals()` and `list_chat_threads()` use.
-- The membership, return columns, SECURITY INVOKER mode, `search_path` and
-- grants are unchanged; a requested, invited, declined, inactive or left row
-- still reads zero, exactly as RLS made it read zero before.
--
-- Rollback:
--   restore public.get_chat_thread(uuid) and
--     public.list_archived_chat_threads(integer) from
--     20270306000000_chat_list_preview_types.sql;
--   restore public.chat_unread_count() from
--     20270127000000_assistant_threads.sql.
-- ============================================================

create or replace function public.chat_unread_count()
returns integer
language sql
stable
security invoker
set search_path = 'public'
as $$
  select coalesce(sum(u.unread), 0)::integer
    from public.chat_participants me
    join public.chat_conversations c on c.id = me.conversation_id
    cross join lateral (
      select count(*)::integer as unread
        from public.chat_messages m
       where m.conversation_id = me.conversation_id
         and m.deleted_at is null
         and m.created_at > coalesce(me.last_read_at, '-infinity'::timestamptz)
         and m.sender_id is distinct from (select auth.uid())
    ) u
   where me.user_id = (select auth.uid())
     and me.status = 'active'
     and c.status = 'active'
     and c.archived_at is null;
$$;

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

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
  last_message_attachment_mime_types text[],
  last_message_has_location boolean,
  last_message_has_visual boolean,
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
    coalesce(unread_counts.unread, 0),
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
    array(
      select a.mime_type
        from public.chat_attachments a
       where a.message_id = last.id
    ),
    coalesce(last.has_location, false),
    coalesce(last.has_visual, false),
    other.user_id,
    me.status,
    me.role,
    me.last_read_at
  from public.chat_participants me
  join public.chat_conversations c on c.id = me.conversation_id
  left join lateral (
    select count(*)::integer as unread
      from public.chat_messages m
     where m.conversation_id = c.id
       and m.deleted_at is null
       and m.created_at > coalesce(me.last_read_at, '-infinity'::timestamptz)
       and m.sender_id is distinct from (select auth.uid())
  ) unread_counts on true
  left join lateral (
    select p.user_id
      from public.chat_participants p
     where p.conversation_id = c.id
       and p.user_id <> me.user_id
     order by p.created_at
     limit 1
  ) other on true
  left join lateral (
    select m.id, m.body, m.sender_kind, m.created_at,
           m.location is not null as has_location,
           m.has_visual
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

create or replace function public.get_chat_thread(p_conversation_id uuid)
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
  last_message_attachment_mime_types text[],
  last_message_has_location boolean,
  last_message_has_visual boolean,
  counterpart_id uuid,
  my_status text,
  my_role text,
  my_last_read_at timestamptz,
  turn_phase text,
  archived_at timestamptz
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
    coalesce(unread_counts.unread, 0),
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
    array(
      select a.mime_type
        from public.chat_attachments a
       where a.message_id = last.id
    ),
    coalesce(last.has_location, false),
    coalesce(last.has_visual, false),
    other.user_id,
    me.status,
    me.role,
    me.last_read_at,
    c.turn_phase,
    c.archived_at
  from public.chat_participants me
  join public.chat_conversations c on c.id = me.conversation_id
  left join lateral (
    select count(*)::integer as unread
      from public.chat_messages m
     where m.conversation_id = c.id
       and m.deleted_at is null
       and m.created_at > coalesce(me.last_read_at, '-infinity'::timestamptz)
       and m.sender_id is distinct from (select auth.uid())
  ) unread_counts on true
  left join lateral (
    select p.user_id
      from public.chat_participants p
     where p.conversation_id = c.id
       and p.user_id <> me.user_id
     order by p.created_at
     limit 1
  ) other on true
  left join lateral (
    select m.id, m.body, m.sender_kind, m.created_at,
           m.location is not null as has_location,
           m.has_visual
      from public.chat_messages m
     where m.conversation_id = c.id
       and m.deleted_at is null
     order by m.created_at desc
     limit 1
  ) last on true
  where me.user_id = (select auth.uid())
    and me.conversation_id = p_conversation_id
    and me.status in ('requested', 'invited', 'active', 'declined')
    and c.archived_at is null
    and (
      c.status = 'requested'
      or exists (
        select 1 from public.chat_messages m
        where m.conversation_id = c.id and m.deleted_at is null
      )
    )
  limit 1
$$;

revoke all on function public.get_chat_thread(uuid) from public, anon;
grant execute on function public.get_chat_thread(uuid) to authenticated;
