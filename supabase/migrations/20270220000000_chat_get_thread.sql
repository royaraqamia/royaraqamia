-- ============================================================
-- One thread's list row, by id (#1033's open path)
--
-- `getThread` resolved a single conversation through `list_chat_threads()` with
-- a 1000-row cap. Every open, and every Realtime hint that refreshed it, paid
-- the list's per-row unread / open-action / last-line / counterpart subqueries
-- and a second `in (1000 ids)` read for the turn phase, then threw all but one
-- row away.
--
-- This function answers the same row for one conversation, through the same
-- participant rules and the same projection, so the thread and the list cannot
-- disagree. It also returns the two columns the thread needs from the
-- conversation row (`turn_phase`, `archived_at`), which the list still reads
-- separately because it projects many rows at once.
--
-- `security invoker` on purpose: RLS on `chat_participants`, `chat_messages`,
-- `chat_attachments` and `chat_agent_actions` still decides which rows exist
-- for the caller, exactly as the list does.
--
-- Rollback:
--   drop function if exists public.get_chat_thread(uuid);
-- ============================================================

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
    select m.id, m.body, m.sender_kind, m.created_at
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
