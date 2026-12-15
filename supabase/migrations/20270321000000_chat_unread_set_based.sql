-- ============================================================
-- The unread badge and thread list read one set-based pass (#2547)
--
-- `chat_unread_totals()` and `list_chat_threads()` each called
-- `public.chat_thread_unread(conversation_id, last_read_at)` once per
-- participant row. Because that helper was SECURITY DEFINER, PostgreSQL could
-- not inline it: every thread paid its own parse/plan/execute of the count
-- query, and `/api/me` awaits the badge on every signed-in document boot.
--
-- The unread count is now one query over the caller's active participant rows.
-- The per-thread LATERAL count uses the partial index
-- `idx_chat_messages_unread (conversation_id, created_at) WHERE deleted_at IS
-- NULL` with both `conversation_id` and `created_at > coalesce(last_read_at,
-- '-infinity')` as index conditions. `public.chat_unread_threads()` returns the
-- caller's unread threads for `list_chat_threads()` in one call, which stays
-- SECURITY INVOKER so its RLS visibility is unchanged; `chat_unread_totals()`
-- runs the same shape directly as SECURITY DEFINER, since it returns only the
-- caller's own aggregate. Semantics are unchanged: an active participant in an
-- active conversation, non-deleted messages created after `last_read_at` (null
-- means all), with a sender distinct from the caller.
--
-- Rollback:
--   restore public.chat_unread_totals() from
--     20270308000000_chat_unread_is_a_range.sql;
--   restore public.list_chat_threads(integer, timestamptz, uuid) from
--     20270309000000_chat_draft_attachments.sql;
--   restore public.chat_thread_unread(uuid, timestamptz) from
--     20270308000000_chat_unread_is_a_range.sql;
--   drop function if exists public.chat_unread_threads();
-- ============================================================

create function public.chat_unread_threads()
returns table (conversation_id uuid, unread integer)
language sql
stable
security definer
set search_path = 'public'
as $$
  select me.conversation_id, u.unread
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
     and u.unread > 0;
$$;

revoke all on function public.chat_unread_threads() from public, anon;
grant execute on function public.chat_unread_threads() to authenticated;

-- The badge: the same per-thread count as the list, summed in the same pass.
-- A requested, invited or declined row and an inactive conversation count zero,
-- exactly as the old membership gate made them count zero before.
create or replace function public.chat_unread_totals()
returns table (messages integer, conversations integer)
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce(sum(u.unread), 0)::integer,
         count(*) filter (where u.unread > 0)::integer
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
     and c.status = 'active';
$$;

-- Replacing the function restates its grants: the body is now SECURITY DEFINER
-- and still returns only the caller's own aggregate.
revoke all on function public.chat_unread_totals() from public, anon;
grant execute on function public.chat_unread_totals() to authenticated;

-- @safety-replace: public.chat_thread_unread(uuid, timestamptz) -> public.chat_unread_threads() (#2547 one set-based unread read replaces the per-thread helper)
drop function if exists public.chat_thread_unread(uuid, timestamptz);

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
  my_draft_body text,
  my_draft_attachment_mime_types text[],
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
    draft.body,
    array(
      select e->>'mimeType'
        from jsonb_array_elements(draft.attachments) e
    ),
    other.user_id,
    me.status,
    me.role,
    me.last_read_at
  from public.chat_participants me
  join public.chat_conversations c on c.id = me.conversation_id
  left join public.chat_unread_threads() unread_counts
    on unread_counts.conversation_id = c.id
  left join lateral (
    select p.user_id
      from public.chat_participants p
     where p.conversation_id = c.id
       and p.user_id <> me.user_id
     order by p.created_at
     limit 1
  ) other on true
  left join public.composer_drafts draft
    on draft.conversation_id = c.id
   and draft.user_id = me.user_id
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
