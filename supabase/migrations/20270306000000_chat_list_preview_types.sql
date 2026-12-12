-- ============================================================
-- The last line's own kind, point and drawing
--
-- The Chats row could only say «مرفق» for every file and nothing at all for a
-- location or the assistant's drawing: the three list reads projected a yes/no
-- attachment flag and no location or visual marker. They now carry the last
-- message's attachment MIME types, whether it holds a point,
-- and whether it holds the assistant's drawing, so the site and the app name
-- the line exactly as the bubble would.
--
-- The functions keep the same signatures and the same participant rules; only
-- the projection grows. Postgres cannot widen a `returns table` in place, so
-- each is revoked and dropped first, then recreated and granted.
--
-- Rollback: re-run the definitions in
--   20270210000000_standalone_assistant_chats.sql (both list reads) and
--   20270220000000_chat_get_thread.sql (the single row).
-- ============================================================

revoke all on function public.list_chat_threads(integer, timestamptz, uuid) from public, anon;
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

revoke all on function public.list_archived_chat_threads(integer) from public, anon;
drop function if exists public.list_archived_chat_threads(integer);

create function public.list_archived_chat_threads(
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

revoke all on function public.get_chat_thread(uuid) from public, anon;
drop function if exists public.get_chat_thread(uuid);

create function public.get_chat_thread(p_conversation_id uuid)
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
