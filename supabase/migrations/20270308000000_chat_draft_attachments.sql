-- ============================================================
-- A chat draft holds the files the member staged (#2419)
--
-- The words half of drafts landed in #2418. A file picked into the composer was
-- still device-local, so a second device restored the sentence and none of its
-- files. A draft row now carries `attachments` too: the same
-- `ChatAttachmentInput` the message carries, uploaded when the file is picked,
-- and shared by the member's devices exactly as the words are.
--
-- The quota is the attachment trigger's rule, read from the same settings and
-- measured from Storage rather than from the client's declaration:
--
--   * five files per draft (`CHAT_ATTACHMENTS_PER_MESSAGE_MAX`);
--   * the member's per-file allowance (`chat_attachment_file_bytes`);
--   * the member's total (`chat_attachment_member_bytes`), counted once per
--     object — a path a message row already claims is not counted again while
--     the draft that uploaded it is still being cleared.
--
-- The declared `byteSize` is never trusted; `storage.objects.metadata->>'size'`
-- is the number, as it is for `private.enforce_chat_attachment_quota`. A draft
-- refusal raises `53400` with a `chat draft …` sentence, which the draft
-- service maps to one Arabic line.
--
-- An assistant draft (`assistant:<key>`) has no conversation until it is sent,
-- and an upload path is `{conversationId}/…`, whose policy reads that first
-- folder. So an assistant draft holds words only and the trigger refuses files
-- on it; its staged files stay device-local until the send mints the thread.
--
-- The daily attachment sweep protects a live draft's objects by reading this
-- column (`ChatAttachmentSweepRepository.listReferencedPaths`), so a staged
-- file is not an orphan while its draft lives. Once the 30-day draft sweep
-- removes the row, the object is an orphan and the attachment sweep removes it
-- on its next pass.
--
-- Rollback:
--   drop function if exists public.save_chat_draft(text, uuid, text, jsonb);
--   drop trigger if exists enforce_chat_draft_attachments on public.composer_drafts;
--   drop function if exists private.enforce_chat_draft_attachments();
--   alter table public.composer_drafts drop constraint if exists composer_drafts_attachments_shape;
--   alter table public.composer_drafts drop column if exists attachments;
--   -- restore public.list_chat_threads from 20270307000000_chat_drafts.sql
-- ============================================================

-- ------------------------------------------------------------
-- The column and its shape
-- ------------------------------------------------------------

alter table public.composer_drafts
  add column if not exists attachments jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'composer_drafts_attachments_shape'
  ) then
    -- The type only: the count and every other bound are the trigger's, so a
    -- malformed shape raises one sentence rather than a check-constraint name.
    alter table public.composer_drafts
      add constraint composer_drafts_attachments_shape
      check (jsonb_typeof(attachments) = 'array');
  end if;
end;
$$;

-- ------------------------------------------------------------
-- The write-time ceiling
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
  v_count := jsonb_array_length(new.attachments);

  if v_count > 5 then
    raise exception 'chat draft holds too many files' using errcode = '53400';
  end if;
  if v_count = 0 then
    return new;
  end if;

  -- An assistant draft has no conversation until it is sent, and the upload
  -- policy reads the conversation from the object's first folder.
  if new.scope_key like 'assistant:%' or new.conversation_id is null then
    raise exception 'chat draft cannot hold files' using errcode = '53400';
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
create trigger enforce_chat_draft_attachments
  before insert or update of attachments on public.composer_drafts
  for each row execute function private.enforce_chat_draft_attachments();

-- ------------------------------------------------------------
-- The partial save
-- ------------------------------------------------------------

-- One statement merges the two halves. The words debounce and the file upload
-- arrive as separate requests — often from the same device a moment apart, and
-- sometimes from two devices at once — so neither may overwrite the half it did
-- not carry. A null argument means "keep what is stored"; an empty array or an
-- empty string is the caller clearing that half. A row left empty on both sides
-- is not a draft and goes, which is also what makes the device's words able to
-- stop existing on the server without deleting a files-only draft.
create or replace function public.save_chat_draft(
  p_scope_key text,
  p_conversation_id uuid default null,
  p_body text default null,
  p_attachments jsonb default null
)
returns table (
  body text,
  attachments jsonb,
  updated_at timestamptz
)
language plpgsql
security invoker
set search_path = 'public'
as $$
declare
  v_body        text;
  v_attachments jsonb;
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
        conversation_id = coalesce(composer_drafts.conversation_id, excluded.conversation_id),
        updated_at = now()
  returning body, attachments, updated_at
    into v_body, v_attachments, v_updated_at;

  if btrim(v_body) = '' and jsonb_array_length(v_attachments) = 0 then
    delete from public.composer_drafts
     where user_id = (select auth.uid())
       and scope_key = p_scope_key;
    return;
  end if;

  return query select v_body, v_attachments, v_updated_at;
end;
$$;

revoke all on function public.save_chat_draft(text, uuid, text, jsonb) from public, anon;
grant execute on function public.save_chat_draft(text, uuid, text, jsonb) to authenticated;

-- ------------------------------------------------------------
-- The list row's staged kinds
-- ------------------------------------------------------------

-- The Chats row drew a files-only draft as nothing, because it had only the
-- words. The MIME list is the same projection the last line uses, so the row
-- can draw «مسودَّة:» plus the type icon and the count.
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
