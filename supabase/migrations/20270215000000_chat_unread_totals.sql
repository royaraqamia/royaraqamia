-- ============================================================
-- The Chats tab's badge counts conversations, not messages
--
-- The bar's Chats slot is a destination now (ADR-0244), and its badge answers
-- the question a member asks at a glance: how many conversations need me. That
-- is WhatsApp's count and the one the old notification centre's tab already
-- implied; the per-row message count stays inside the list, where each thread
-- draws its own number.
--
-- `chat_unread_count()` still answers the message sum, unchanged, because it is
-- the existing contract and its own test pins its shape. This function adds the
-- second number in one pass: the same per-participant read, aggregated twice.
-- It stays a single round trip, so the promise behind #1803 - the badge never
-- opens the list - holds for the new count too.
--
-- `security invoker` on purpose: RLS on `chat_participants` and `chat_messages`
-- still decides which rows exist for the caller, exactly as `chat_unread_count`
-- does.
--
-- Rollback:
--   drop function if exists public.chat_unread_totals();
-- ============================================================

create function public.chat_unread_totals()
returns table (messages integer, conversations integer)
language sql
stable
security invoker
set search_path = 'public'
as $$
  with per_thread as (
    select me.conversation_id,
           coalesce((
             select count(*)::integer
               from public.chat_messages m
              where m.conversation_id = me.conversation_id
                and m.deleted_at is null
                and m.sender_id is distinct from me.user_id
                and (me.last_read_at is null or m.created_at > me.last_read_at)
           ), 0) as unread
      from public.chat_participants me
     where me.user_id = (select auth.uid())
       and me.status in ('requested', 'invited', 'active', 'declined')
  )
  select coalesce(sum(unread), 0)::integer,
         coalesce(count(*) filter (where unread > 0), 0)::integer
    from per_thread;
$$;

revoke all on function public.chat_unread_totals() from public, anon;
grant execute on function public.chat_unread_totals() to authenticated;
