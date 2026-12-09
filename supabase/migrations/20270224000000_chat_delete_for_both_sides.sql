-- ============================================================
-- A private thread deletes for both sides (ADR-0113 amendment)
--
-- The rule is Telegram's: in a one-to-one thread — a direct chat or an
-- assistant thread — either participant may remove any line, and the line
-- vanishes for both of them. A group keeps the old rule: the sender removes
-- their own line only.
--
-- The write is one SECURITY DEFINER function rather than a wider RLS UPDATE
-- policy on `chat_messages`, because the same tombstone must also release the
-- message's attachment rows, and those belong to the uploader rather than to
-- whoever is deleting. The function is the single gate:
--
--   * signed in, active member of an active thread            -> allowed
--   * direct / agent: any message                             -> allowed
--   * group: the sender's own message                         -> allowed
--   * an unknown id, an already tombstoned row, anything else -> false (the
--     service answers 403)
--
-- The tombstone itself is unchanged (ADR-0113 decision 5): the existing guard
-- clears the body, never stamps `edited_at`, and a tombstone is final. The
-- `deleted_at is null` filter makes a second delete a no-op, and the concurrent
-- case answers true because the caller's intent has already been met.
--
-- The attachment rows go with the message, whoever uploaded them; the objects
-- they named become orphans and the daily sweep removes them
-- (`backend/services/chat/chat-attachment-sweep.ts`).
--
-- A reader can no longer see that something was deleted, exactly as before;
-- a report filed before the delete still carries its frozen snapshot.
--
-- Rollback: drop function if exists public.tombstone_chat_message(uuid);
-- ============================================================

create or replace function public.tombstone_chat_message(p_message_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_conversation uuid;
  v_kind         text;
  v_sender       uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select m.conversation_id, m.sender_id
    into v_conversation, v_sender
    from public.chat_messages m
   where m.id = p_message_id
     and m.deleted_at is null;

  -- Unknown, or already a tombstone: nothing changed.
  if v_conversation is null then
    return false;
  end if;

  if not private.chat_is_participant(v_conversation, v_uid) then
    return false;
  end if;

  select c.kind into v_kind
    from public.chat_conversations c
   where c.id = v_conversation;

  if v_kind is null then
    return false;
  end if;

  -- An open proposal is a write waiting for the member's answer; deleting the
  -- line would strand it. The surface already withholds the control; the gate
  -- refuses it too.
  if exists (
    select 1
      from public.chat_agent_actions a
     where a.message_id = p_message_id
       and a.status = 'proposed'
  ) then
    return false;
  end if;

  -- A group stays the old rule: you remove what you wrote. A direct or agent
  -- thread is one-to-one, so either side removes anything.
  if v_kind = 'group' and v_sender is distinct from v_uid then
    return false;
  end if;

  update public.chat_messages
     set deleted_at = now(),
         body = null
   where id = p_message_id
     and deleted_at is null;

  if not found then
    -- A concurrent delete got there first; the caller's intent is met.
    return exists (
      select 1
        from public.chat_messages
       where id = p_message_id
         and deleted_at is not null
    );
  end if;

  delete from public.chat_attachments
   where message_id = p_message_id;

  return true;
end;
$$;

revoke all on function public.tombstone_chat_message(uuid) from public, anon;
grant execute on function public.tombstone_chat_message(uuid) to authenticated;

comment on function public.tombstone_chat_message(uuid) is
  'Tombstones a message for both sides when the caller may remove it (ADR-0113): any line in a direct or agent thread, own lines in a group.';

-- A tombstoned message's attachments are no longer readable, even if a row
-- survives some future write path. The thread read already filters the
-- tombstone; this keeps the attachment read on the same rule.
drop policy if exists "Members read attachments" on public.chat_attachments;
create policy "Members read attachments"
  on public.chat_attachments for select
  to authenticated
  using (
    exists (
      select 1
        from public.chat_messages m
       where m.id = message_id
         and m.deleted_at is null
         and private.chat_is_participant(m.conversation_id, (select auth.uid()))
    )
  );
