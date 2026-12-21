-- ============================================================
-- Forwarding a chat message is a live-linked copy (#2716)
--
-- A forward is written as a normal message row in the destination thread, with
-- its files and generated media copied into that thread's folder so the
-- recipient can read them without belonging to the source conversation. The
-- row points back at the root source message through `forwarded_from_id`, and
-- carries the original sender's identity on the copy:
--
--   * original edits mirror to every live copy (an AFTER UPDATE trigger);
--   * deleting the original tombstones every copy (same function that owns
--     message deletion), so a deleted original removes its forwards;
--   * a forwarded row is immutable: the guard refuses its body edits, and the
--     RLS update policy never matches it;
--   * a client can only create a forwarded row through
--     `forward_chat_message`, which derives the root message and sender from
--     the source row the caller is allowed to read. Direct inserts with
--     `forwarded_from_id` are refused by the insert policy.
--
-- Files/media/location/drawings are copied once into the destination, while
-- the editable body stays live-linked to the original.
--
-- Rollback:
--   drop function if exists public.forward_chat_message(uuid, uuid, jsonb);
--   drop trigger if exists trg_chat_messages_mirror_forward on public.chat_messages;
--   drop function if exists private.mirror_forwarded_message();
--   restore private.guard_chat_message_columns() and public.tombstone_chat_message(uuid)
--     from 20270327000000_chat_message_transcript.sql / 20270224000000_chat_delete_for_both_sides.sql;
--   drop index if exists idx_chat_messages_forwarded_from;
--   alter table public.chat_messages
--     drop column if exists forwarded_specialist_key,
--     drop column if exists forwarded_from_user_id,
--     drop column if exists forwarded_from_kind,
--     drop column if exists forwarded_from_id;
-- ============================================================

alter table public.chat_messages
  add column if not exists forwarded_from_id uuid references public.chat_messages (id) on delete cascade,
  add column if not exists forwarded_from_kind text,
  add column if not exists forwarded_from_user_id uuid references public.users (id) on delete set null,
  add column if not exists forwarded_specialist_key text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chat_messages_forwarded_kind'
  ) then
    alter table public.chat_messages
      add constraint chat_messages_forwarded_kind
      check (forwarded_from_kind is null or forwarded_from_kind in ('user', 'agent'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'chat_messages_forwarded_shape'
  ) then
    alter table public.chat_messages
      add constraint chat_messages_forwarded_shape
      check (forwarded_from_id is null or forwarded_from_kind is not null);
  end if;
end;
$$;

create index if not exists idx_chat_messages_forwarded_from
  on public.chat_messages (forwarded_from_id)
  where forwarded_from_id is not null;

-- ------------------------------------------------------------
-- The column guard: forwarded rows stay immutable, mirror writes pass
-- ------------------------------------------------------------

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
     or new.client_id is distinct from old.client_id
     or new.forwarded_from_id is distinct from old.forwarded_from_id
     or new.forwarded_from_kind is distinct from old.forwarded_from_kind
     or new.forwarded_from_user_id is distinct from old.forwarded_from_user_id
     or new.forwarded_specialist_key is distinct from old.forwarded_specialist_key then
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
    if old.forwarded_from_id is not null then
      -- Only the source-edit mirror trigger may rewrite a forwarded copy, and
      -- it passes the original's edited_at through with the flag set.
      if current_setting('app.chat_forward_write', true) <> 'on' then
        raise exception 'a forwarded message cannot be edited' using errcode = '42501';
      end if;
      return new;
    end if;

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
  'Message identity, final tombstones, a twenty-four-hour edit window, the worker transcript write and immutable forwarded copies (ADR-0113, ADR-0126).';

-- ------------------------------------------------------------
-- Live link: an original edit updates every forwarded copy
-- ------------------------------------------------------------

create or replace function private.mirror_forwarded_message()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if old.forwarded_from_id is null
     and new.deleted_at is null
     and new.body is distinct from old.body then
    perform set_config('app.chat_forward_write', 'on', true);
    update public.chat_messages
       set body = new.body,
           edited_at = new.edited_at
     where forwarded_from_id = new.id
       and deleted_at is null;
    perform set_config('app.chat_forward_write', 'off', true);
  end if;
  return null;
end;
$$;

revoke all on function private.mirror_forwarded_message() from public, anon, authenticated;

drop trigger if exists trg_chat_messages_mirror_forward on public.chat_messages;
create trigger trg_chat_messages_mirror_forward
  after update of body on public.chat_messages
  for each row execute function private.mirror_forwarded_message();

-- ------------------------------------------------------------
-- Deleting an original removes its forwarded copies
-- ------------------------------------------------------------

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

  -- Copies of the original go with it, wherever they were forwarded. Their
  -- rows become tombstones and their attachment rows leave the roster; the
  -- daily sweep owns the copied objects.
  delete from public.chat_attachments
   where message_id in (
     select id
       from public.chat_messages
      where forwarded_from_id = p_message_id
   );

  update public.chat_messages
     set deleted_at = now(),
         body = null
   where forwarded_from_id = p_message_id
     and deleted_at is null;

  delete from public.chat_attachments
   where message_id = p_message_id;

  return true;
end;
$$;

revoke all on function public.tombstone_chat_message(uuid) from public, anon;
grant execute on function public.tombstone_chat_message(uuid) to authenticated;

comment on function public.tombstone_chat_message(uuid) is
  'Tombstones a message for both sides when the caller may remove it; an original message also tombstones its forwarded copies (ADR-0113).';

-- ------------------------------------------------------------
-- A forwarded row is written only through the guarded function
-- ------------------------------------------------------------

drop policy if exists "Members write their own messages" on public.chat_messages;
create policy "Members write their own messages"
  on public.chat_messages for insert
  to authenticated
  with check (
    sender_kind = 'user'
    and sender_id = (select auth.uid())
    and forwarded_from_id is null
    and private.chat_can_write(conversation_id, (select auth.uid()))
  );

drop policy if exists "Members edit their own messages" on public.chat_messages;
create policy "Members edit their own messages"
  on public.chat_messages for update
  to authenticated
  using (
    sender_id = (select auth.uid())
    and deleted_at is null
    and forwarded_from_id is null
  )
  with check (
    sender_id = (select auth.uid())
    and forwarded_from_id is null
  );

create or replace function public.forward_chat_message(
  p_source_message_id uuid,
  p_conversation_id uuid,
  p_media jsonb default null
)
returns public.chat_messages
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_source     public.chat_messages;
  v_target     public.chat_conversations;
  v_root       uuid;
  v_kind       text;
  v_user       uuid;
  v_specialist text;
  v_row        public.chat_messages;
  v_items      jsonb;
  v_item       jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_source
    from public.chat_messages
   where id = p_source_message_id;
  if v_source.id is null then
    raise exception 'source message not found' using errcode = 'P0002';
  end if;

  if not private.chat_is_participant(v_source.conversation_id, v_uid) then
    raise exception 'source not readable' using errcode = '42501';
  end if;

  if v_source.deleted_at is not null then
    raise exception 'source message deleted' using errcode = 'P0002';
  end if;

  if exists (
    select 1
      from public.chat_agent_actions a
     where a.message_id = p_source_message_id
  ) then
    raise exception 'action card cannot be forwarded' using errcode = '22023';
  end if;

  select * into v_target
    from public.chat_conversations
   where id = p_conversation_id;
  if v_target.id is null
     or v_target.archived_at is not null
     or not private.chat_can_write(p_conversation_id, v_uid) then
    raise exception 'target not writable' using errcode = '42501';
  end if;

  if p_media is not null then
    if jsonb_typeof(p_media) <> 'object' then
      raise exception 'media must be an object' using errcode = '22023';
    end if;
    if p_media ? 'items' then
      v_items := p_media -> 'items';
    else
      v_items := jsonb_build_array(p_media);
    end if;
    if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) > 4 then
      raise exception 'invalid media list' using errcode = '22023';
    end if;
    for v_item in select value from jsonb_array_elements(v_items) loop
      if jsonb_typeof(v_item) <> 'object'
         or not (coalesce(v_item ->> 'kind', '') in ('image', 'video', 'audio', 'file'))
         or coalesce(v_item ->> 'mimeType', '') = ''
         or char_length(v_item ->> 'mimeType') > 120
         or coalesce(v_item ->> 'url', '') not like '/api/chats/media?%'
         or char_length(v_item ->> 'url') > 2048
         or position(
              'conversationId=' || p_conversation_id::text in (v_item ->> 'url')
            ) = 0
         or (
              v_item ? 'fileName'
              and (
                char_length(coalesce(v_item ->> 'fileName', '')) < 1
                or char_length(v_item ->> 'fileName') > 255
              )
            )
         or (
              v_item ? 'appName'
              and char_length(coalesce(v_item ->> 'appName', '')) > 120
            )
         or (
              v_item ? 'transcript'
              and char_length(coalesce(v_item ->> 'transcript', '')) > 20000
            ) then
        raise exception 'invalid media descriptor' using errcode = '22023';
      end if;
    end loop;
  end if;

  if v_source.forwarded_from_id is not null then
    v_root := v_source.forwarded_from_id;
    v_kind := v_source.forwarded_from_kind;
    v_user := v_source.forwarded_from_user_id;
    v_specialist := v_source.forwarded_specialist_key;
  else
    v_root := v_source.id;
    v_kind := v_source.sender_kind;
    if v_kind = 'system' then
      raise exception 'system message cannot be forwarded' using errcode = '22023';
    end if;
    v_user := v_source.sender_id;
    if v_kind = 'agent' then
      select c.specialist_key
        into v_specialist
        from public.chat_conversations c
       where c.id = v_source.conversation_id;
    end if;
  end if;

  insert into public.chat_messages (
    conversation_id,
    sender_id,
    sender_kind,
    body,
    edited_at,
    location,
    visual_svg,
    visual_width,
    visual_height,
    media,
    forwarded_from_id,
    forwarded_from_kind,
    forwarded_from_user_id,
    forwarded_specialist_key
  ) values (
    p_conversation_id,
    v_uid,
    'user',
    v_source.body,
    v_source.edited_at,
    v_source.location,
    v_source.visual_svg,
    v_source.visual_width,
    v_source.visual_height,
    p_media,
    v_root,
    v_kind,
    v_user,
    v_specialist
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.forward_chat_message(uuid, uuid, jsonb) from public, anon;
grant execute on function public.forward_chat_message(uuid, uuid, jsonb) to authenticated, service_role;

comment on function public.forward_chat_message(uuid, uuid, jsonb) is
  'Writes a live-linked forwarded copy of a message the caller can read into a thread the caller can write; derives the original sender from the source row.';
