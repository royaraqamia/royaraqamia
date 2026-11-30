-- ============================================================
-- Archive and restore a chat thread (#2011)
--
-- `chat_conversations.archived_at` is a column (#2008): archiving puts a thread
-- away without deleting its messages, attachments, actions or report evidence,
-- and restoring only clears the stamp. A specialist thread's slot is the live
-- row (`private.owned_item_count` counts `archived_at is null`), so archiving
-- is how a member frees a slot; the list read already hides an archived row.
--
-- The write is a security-definer function for the same reason
-- `withdraw_chat_request` is: authenticated holds no UPDATE grant on
-- `chat_conversations` and no UPDATE policy exists, so a member could not move
-- the archive stamp through the table. The function does the membership check
-- itself, because bypassing RLS also bypasses the participant policy.
--
-- Rollback:
--   drop function if exists public.set_chat_thread_archived(uuid, boolean);
-- ============================================================

create or replace function public.set_chat_thread_archived(
  p_conversation_id uuid,
  p_archived boolean
)
returns boolean
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_status text;
begin
  if v_uid is null then
    raise exception 'يلزم تسجيل الدخول' using errcode = '42501';
  end if;

  -- Only an active member may put a thread away or bring it back. A requested
  -- or invited row is still a request waiting on this member, not a thread
  -- they have joined, so it is not theirs to archive.
  select p.status into v_status
    from public.chat_participants p
   where p.conversation_id = p_conversation_id
     and p.user_id = v_uid;

  if v_status is distinct from 'active' then
    raise exception 'أنت لست عضواً في هذه المحادثة' using errcode = '42501';
  end if;

  -- One update either way, so `unarchive` is idempotent: it clears a stamp
  -- that is already null without refusing, and the caller never learns a
  -- "no such thread" from a no-op. `found` is false only when the thread row is
  -- gone, which the service answers as 404.
  update public.chat_conversations
     set archived_at = case when p_archived then now() else null end,
         updated_at = now()
   where id = p_conversation_id;

  return found;
end;
$$;

revoke all on function public.set_chat_thread_archived(uuid, boolean) from public, anon;
grant execute on function public.set_chat_thread_archived(uuid, boolean) to authenticated;

comment on function public.set_chat_thread_archived(uuid, boolean) is
  'Puts a thread away or restores it for an active member (#2011); archive is a column, never a delete.';
