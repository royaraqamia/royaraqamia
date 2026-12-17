-- ============================================================
-- A voice note's transcript lands in its own message row (ADR-0126)
--
-- The durable turn writes the member's question before a worker starts, so a
-- voice note exists as an attachment-only row first. When the worker transcribes
-- it, the words have to become the message body for the thread and later turns
-- (ADR-0126 decision 3), without marking the member's message as edited by them.
--
-- `private.guard_chat_message_columns` normally stamps `edited_at` on every body
-- change. A server-side transcript write is not a member edit: the trusted
-- security-definer function below sets a transaction-local flag, and the guard
-- preserves `edited_at` while that flag is on. The same function refuses a row
-- that is not a live user message carrying an audio attachment, and is callable
-- by service_role only.
--
-- Rollback:
--   drop function if exists public.set_chat_message_transcript(uuid, uuid, text);
--   restore private.guard_chat_message_columns() from 20270202000000_chat_edit_window.sql
-- ============================================================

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

    -- The worker's transcript is the message's first words, not a member edit.
    -- The flag is set only by set_chat_message_transcript for one transaction.
    if current_setting('app.chat_transcript_write', true) = 'on' then
      new.edited_at := old.edited_at;
    else
      new.edited_at := now();
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_chat_message_columns() from public, anon, authenticated;

comment on function private.guard_chat_message_columns() is
  'Message identity, final tombstones, a twenty-four-hour edit window (ADR-0113) and the worker transcript write (ADR-0126).';

create or replace function public.set_chat_message_transcript(
  p_message_id uuid,
  p_user_id uuid,
  p_body text
)
returns boolean
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
begin
  if p_message_id is null or p_user_id is null or v_body is null then
    return false;
  end if;

  if char_length(v_body) > 4000 then
    raise exception 'voice transcript is too long' using errcode = '22001';
  end if;

  if not exists (
    select 1
      from public.chat_messages m
     where m.id = p_message_id
       and m.sender_id = p_user_id
       and m.sender_kind = 'user'
       and m.deleted_at is null
       and exists (
         select 1
           from public.chat_attachments a
          where a.message_id = m.id
            and lower(a.mime_type) like 'audio/%'
       )
  ) then
    return false;
  end if;

  perform set_config('app.chat_transcript_write', 'on', true);

  update public.chat_messages
     set body = v_body
   where id = p_message_id
     and sender_id = p_user_id
     and sender_kind = 'user'
     and deleted_at is null;

  return found;
end;
$$;

revoke all on function public.set_chat_message_transcript(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_chat_message_transcript(uuid, uuid, text) to service_role;

comment on function public.set_chat_message_transcript(uuid, uuid, text) is
  'Writes a voice note''s transcript into its message body without marking the member''s message as edited (ADR-0126).';
