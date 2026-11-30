-- The edit window is twenty-four hours, and it is enforced again (ADR-0113).
--
-- `20261115150000_chat_message_client_id.sql` recreated this guard to add the
-- `client_id` identity check and, in doing so, dropped both the age check and the
-- branch that clears a body carried by a tombstone. The repository still cleared
-- the body and both clients still hid the edit action after fifteen minutes, so
-- the surface looked correct while the database accepted edits of any age.
--
-- Restore the two branches and widen the window to twenty-four hours. The RLS
-- UPDATE policy stays identity-only: the guard is the single place that decides
-- age, so a policy and a trigger cannot disagree about it.
--
-- Reversible by restoring the 20261115150000 definition of this function.

create or replace function private.guard_chat_message_columns()
returns trigger
language plpgsql
set search_path = 'public'
as $$
begin
  if new.conversation_id <> old.conversation_id
     or new.sender_id is distinct from old.sender_id
     or new.sender_kind <> old.sender_kind
     or new.created_at <> old.created_at
     or new.reply_to_id is distinct from old.reply_to_id
     or new.client_id is distinct from old.client_id then
    raise exception 'a message keeps its identity' using errcode = '42501';
  end if;

  -- A tombstone answers first and never consults the clock: a member may delete
  -- what they wrote at any age, and a deleted row keeps no body.
  if old.deleted_at is not null then
    if new.deleted_at is null or new.body is not null then
      raise exception 'a deleted message stays deleted' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.deleted_at is not null then
    new.body := null;
    new.edited_at := old.edited_at;
    return new;
  end if;

  if new.body is distinct from old.body then
    if old.created_at <= now() - interval '24 hours' then
      raise exception 'a message is edited within twenty-four hours' using errcode = '42501';
    end if;

    new.edited_at := now();
  end if;

  return new;
end;
$$;

revoke all on function private.guard_chat_message_columns() from public, anon, authenticated;

comment on function private.guard_chat_message_columns() is
  'Message identity, final tombstones and a twenty-four-hour edit window (ADR-0113).';
