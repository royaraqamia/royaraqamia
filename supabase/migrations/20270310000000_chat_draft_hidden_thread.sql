-- ============================================================
-- An assistant draft carries the thread its first file minted (#2420)
--
-- #2419 gave a draft its files, but an `assistant:<key>` draft could hold none:
-- the upload path is `{conversationId}/…` and the bucket policy reads that first
-- folder, while a new assistant chat had no conversation until its first
-- message. So a file staged in a new assistant chat stayed device-local.
--
-- The draft can now name the hidden thread the first staged file mints. The
-- thread is created by `startSpecialistThread` / `createAssistantChat` before the
-- upload, stays invisible to both list reads and the thread cap until a visible
-- message exists, and is protected from the empty-thread sweep by the draft row
-- (`private.chat_thread_is_empty`). Once the draft expires, the sweep removes
-- the thread and the attachment sweep removes its objects.
--
-- The scope shape now requires a conversation only for `chat:` scopes; an
-- assistant draft may still be words-only. The draft trigger accepts files on
-- an assistant draft only when the named thread is the caller's own hidden
-- `agent` thread and, for a named key, its `specialist_key` matches. `new` is
-- the general assistant key and names a thread with no specialist key. The rule
-- lives in the trigger because `composer_drafts` also takes direct writes; the
-- service answers the same checks with an Arabic sentence first.
--
-- `save_chat_draft` now returns `conversation_id` so another device reads the
-- thread it must restore the staged files into.
--
-- Rollback:
--   revoke all on function public.save_chat_draft(text, uuid, text, jsonb) from public, anon;
--   drop function if exists public.save_chat_draft(text, uuid, text, jsonb);
--   -- restore public.save_chat_draft from 20270309000000_chat_draft_attachments.sql
--   -- restore private.enforce_chat_draft_attachments and its trigger from
--   --   20270309000000_chat_draft_attachments.sql
--   alter table public.composer_drafts drop constraint if exists composer_drafts_scope_shape;
--   alter table public.composer_drafts add constraint composer_drafts_scope_shape check (
--     (scope_key like 'chat:%' and conversation_id is not null)
--     or (scope_key like 'assistant:%' and conversation_id is null)
--   );
-- ============================================================

-- ------------------------------------------------------------
-- The shape
-- ------------------------------------------------------------

alter table public.composer_drafts
  drop constraint if exists composer_drafts_scope_shape;

-- A `chat:` draft always writes to the thread its key names. An assistant draft
-- may name the hidden thread its first file minted, or none while it is words
-- only. The trigger below owns what that thread may be.
alter table public.composer_drafts
  add constraint composer_drafts_scope_shape check (
    (scope_key like 'chat:%' and conversation_id is not null)
    or (scope_key like 'assistant:%')
  );

-- ------------------------------------------------------------
-- The write-time ceiling, now with an assistant thread
-- ------------------------------------------------------------

create or replace function private.enforce_chat_draft_attachments()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_file   bigint;
  v_member bigint;
  v_count  integer;
  v_sent   bigint;
  v_draft  bigint;
begin
  -- An assistant draft may name only its own hidden agent thread: the general
  -- key names a thread with no specialist, a named key a thread of that
  -- specialist. Membership is the ownership rule; a draft never borrows another
  -- member's thread.
  if new.scope_key like 'assistant:%' and new.conversation_id is not null then
    if not exists (
      select 1
        from public.chat_conversations c
       where c.id = new.conversation_id
         and c.kind = 'agent'
         and case
               when substr(new.scope_key, 11) = 'new' then c.specialist_key is null
               else c.specialist_key = substr(new.scope_key, 11)
             end
         and exists (
           select 1
             from public.chat_participants p
            where p.conversation_id = c.id
              and p.user_id = new.user_id
              and p.status = 'active'
         )
    ) then
      raise exception 'chat draft thread is not this draft''s' using errcode = '22023';
    end if;
  end if;

  v_count := jsonb_array_length(new.attachments);

  if v_count > 5 then
    raise exception 'chat draft holds too many files' using errcode = '53400';
  end if;
  if v_count = 0 then
    return new;
  end if;

  -- Files need a thread: the upload path names it, and the assistant draft's
  -- is the hidden one minted before the first upload (#2420).
  if new.conversation_id is null then
    raise exception 'chat draft cannot hold files without a thread' using errcode = '22023';
  end if;

  -- The contract's ChatAttachmentInput, minimally: a path, a name, a type and
  -- a positive declared size. The size is measured below, never trusted.
  if exists (
    select 1
      from jsonb_array_elements(new.attachments) e
     where jsonb_typeof(e) <> 'object'
        or coalesce(e->>'storagePath', '') = ''
        or coalesce(e->>'fileName', '') = ''
        or coalesce(e->>'mimeType', '') = ''
        or (e->>'byteSize') !~ '^[0-9]{1,18}$'
        or (e->>'byteSize')::bigint <= 0
  ) then
    raise exception 'chat draft attachments are not valid' using errcode = '22023';
  end if;

  select s.chat_attachment_file_bytes, s.chat_attachment_member_bytes
    into v_file, v_member
    from public.app_settings s
   where s.id;

  -- Each path is the caller's own object, in this draft's thread, and inside
  -- the per-file allowance Storage actually recorded.
  if exists (
    select 1
      from jsonb_array_elements(new.attachments) e
      left join storage.objects o
        on o.bucket_id = 'chat-attachments'
       and o.name = e->>'storagePath'
     where o.id is null
        or o.owner::text <> new.user_id::text
        or private.chat_attachment_conversation(e->>'storagePath')
           is distinct from new.conversation_id
        or case
             when o.metadata->>'size' ~ '^[0-9]{1,18}$'
               then (o.metadata->>'size')::bigint > v_file
             else true
           end
  ) then
    raise exception 'chat draft file is too large' using errcode = '53400';
  end if;

  -- The stored size is Storage's, never the client's declaration — the same
  -- rule the message's own trigger applies, so the draft's copy cannot claim a
  -- small number and the composer's meters count the real one.
  new.attachments := (
    select jsonb_agg(
             e || jsonb_build_object('byteSize', (o.metadata->>'size')::bigint)
             order by ord
           )
      from jsonb_array_elements(new.attachments) with ordinality as x(e, ord)
      join storage.objects o
        on o.bucket_id = 'chat-attachments'
       and o.name = e->>'storagePath'
  );

  -- The member's total: every message row they own, plus every draft path they
  -- own that no message row already claims. A sent message and the draft that
  -- uploaded it name the same object, and it is spent once.
  select coalesce(sum(a.byte_size), 0)
    into v_sent
    from public.chat_attachments a
   where a.uploader_id = new.user_id;

  with sent as (
    select a.storage_path
      from public.chat_attachments a
     where a.uploader_id = new.user_id
  ),
  paths as (
    select e->>'storagePath' as path
      from public.composer_drafts d
     cross join lateral jsonb_array_elements(d.attachments) e
     where d.user_id = new.user_id
       and d.scope_key <> new.scope_key
    union
    select e->>'storagePath'
      from jsonb_array_elements(new.attachments) e
  )
  select coalesce(sum(
           case
             when o.metadata->>'size' ~ '^[0-9]{1,18}$'
               then (o.metadata->>'size')::bigint
             else 0
           end
         ), 0)
    into v_draft
    from paths p
    join storage.objects o
      on o.bucket_id = 'chat-attachments'
     and o.name = p.path
   where p.path not in (select storage_path from sent);

  if v_sent + v_draft > v_member then
    raise exception 'chat draft member storage is full' using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_draft_attachments() from public, anon, authenticated;

drop trigger if exists enforce_chat_draft_attachments on public.composer_drafts;
-- A conversation or key change alone must still be judged: an update that names
-- a thread (or turns a thread draft into an assistant one) without touching the
-- files is how a draft would borrow another's.
create trigger enforce_chat_draft_attachments
  before insert or update of attachments, conversation_id, scope_key on public.composer_drafts
  for each row execute function private.enforce_chat_draft_attachments();

-- ------------------------------------------------------------
-- The partial save, now answering the hidden thread
-- ------------------------------------------------------------

revoke all on function public.save_chat_draft(text, uuid, text, jsonb) from public, anon;
drop function if exists public.save_chat_draft(text, uuid, text, jsonb);

create function public.save_chat_draft(
  p_scope_key text,
  p_conversation_id uuid default null,
  p_body text default null,
  p_attachments jsonb default null
)
returns table (
  body text,
  attachments jsonb,
  conversation_id uuid,
  updated_at timestamptz
)
language plpgsql
security invoker
set search_path = 'public'
as $$
declare
  v_body        text;
  v_attachments jsonb;
  v_conversation_id uuid;
  v_updated_at  timestamptz;
begin
  insert into public.composer_drafts (
    user_id,
    scope_key,
    conversation_id,
    body,
    attachments,
    updated_at
  )
  values (
    (select auth.uid()),
    p_scope_key,
    p_conversation_id,
    coalesce(p_body, ''),
    coalesce(p_attachments, '[]'::jsonb),
    now()
  )
  on conflict (user_id, scope_key) do update
    set body = coalesce(p_body, composer_drafts.body),
        attachments = coalesce(p_attachments, composer_drafts.attachments),
        -- The first minted thread wins: a second mint that lands before the
        -- first save is refused by the service and swept if it happens, so the
        -- draft never silently moves its files to a different thread.
        conversation_id = coalesce(composer_drafts.conversation_id, excluded.conversation_id),
        updated_at = now()
  returning body, attachments, conversation_id, updated_at
    into v_body, v_attachments, v_conversation_id, v_updated_at;

  if btrim(v_body) = '' and jsonb_array_length(v_attachments) = 0 then
    delete from public.composer_drafts
     where user_id = (select auth.uid())
       and scope_key = p_scope_key;
    return;
  end if;

  return query select v_body, v_attachments, v_conversation_id, v_updated_at;
end;
$$;

revoke all on function public.save_chat_draft(text, uuid, text, jsonb) from public, anon;
grant execute on function public.save_chat_draft(text, uuid, text, jsonb) to authenticated;
