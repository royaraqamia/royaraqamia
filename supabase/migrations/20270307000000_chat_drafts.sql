-- ============================================================
-- Composer drafts, held by the server (#2413's follow-up)
--
-- A chat draft was a device row only: a member who started a sentence on the
-- phone could not finish it on the laptop, and the Chats list had nothing to
-- draw in place of the last line. One row per member and composer scope now
-- holds the unsent words, and the live list read projects the caller's own row
-- so the row can say «مسودَّة:» before the message is sent.
--
-- A draft is not a message: no Outbox intent, no attachment row, no unread
-- count. The row is private to its member (RLS) and expires after thirty days
-- (`chat_drafts_sweep_expired`, called by the daily thread sweep). The
-- attachment half — files uploaded while the draft is still being written — is
-- a later change; this table carries the words only.
--
-- Rollback:
--   drop function if exists public.chat_drafts_sweep_expired(timestamptz, integer);
--   -- restore private.chat_thread_is_empty from 20270222000000_chat_thread_sweep.sql
--   -- restore public.list_chat_threads from 20270306000000_chat_list_preview_types.sql
--   drop table if exists public.composer_drafts;
-- ============================================================

create table if not exists public.composer_drafts (
  user_id uuid not null references public.users (id) on delete cascade,
  -- The client's own key: `chat:<conversation uuid>` or `assistant:<key>`.
  scope_key text not null check (char_length(scope_key) between 7 and 100),
  -- The thread a `chat:` scope writes to; null for the first message to an
  -- assistant, which has no conversation until it is sent.
  conversation_id uuid references public.chat_conversations (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  updated_at timestamptz not null default now(),
  primary key (user_id, scope_key),
  constraint composer_drafts_scope_shape check (
    (scope_key like 'chat:%' and conversation_id is not null)
    or (scope_key like 'assistant:%' and conversation_id is null)
  )
);

create index if not exists idx_composer_drafts_conversation
  on public.composer_drafts (conversation_id)
  where conversation_id is not null;

-- The expiry sweep walks this one.
create index if not exists idx_composer_drafts_updated
  on public.composer_drafts (updated_at);

alter table public.composer_drafts enable row level security;

-- One policy covers read, write, update and delete: a draft has no other
-- audience, and the caller's own id is the whole boundary.
create policy "Members own their drafts"
  on public.composer_drafts
  for all
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.composer_drafts from public, anon;
grant select, insert, update, delete on public.composer_drafts to authenticated;
grant select, delete on public.composer_drafts to service_role;

-- An empty assistant thread is one a draft minted and never sent. The sweep
-- must not delete it while the draft still lives; once the draft row is gone,
-- the ordinary empty-thread rule applies again.
create or replace function private.chat_thread_is_empty(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = 'public'
as $$
  select not exists (
           select 1
             from public.chat_messages m
            where m.conversation_id = p_conversation_id
              and m.deleted_at is null
         )
     and not exists (
           select 1
             from public.chat_agent_actions a
            where a.conversation_id = p_conversation_id
         )
     and not exists (
           select 1
             from public.agent_turns t
            where t.conversation_id = p_conversation_id
         )
     and not exists (
           select 1
             from public.chat_visual_renders v
            where v.conversation_id = p_conversation_id
         )
     and not exists (
           select 1
             from public.agent_memories am
            where am.thread_id = p_conversation_id
         )
     and not exists (
           select 1
             from public.composer_drafts d
            where d.conversation_id = p_conversation_id
         );
$$;

revoke all on function private.chat_thread_is_empty(uuid) from public, anon, authenticated;

-- The list row carries the caller's own draft words. The function is security
-- invoker, so the join sees only the row its RLS policy admits; the explicit
-- user id makes the intended reader obvious.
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

-- The daily thread sweep calls this before deleting empty threads. One bounded
-- page per call, so a backlog is drained across days rather than in one run.
create or replace function public.chat_drafts_sweep_expired(
  p_older_than timestamptz,
  p_limit integer
)
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_rows tid[];
  v_deleted integer := 0;
begin
  if p_older_than is null then
    raise exception 'a cutoff is required';
  end if;

  select array_agg(candidate.ctid)
    into v_rows
    from (
      select ctid
        from public.composer_drafts
       where updated_at < p_older_than
       order by updated_at
       limit least(greatest(coalesce(p_limit, 500), 1), 1000)
       for update skip locked
    ) candidate;

  if v_rows is null then
    return 0;
  end if;

  delete from public.composer_drafts
   where ctid = any(v_rows);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.chat_drafts_sweep_expired(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.chat_drafts_sweep_expired(timestamptz, integer)
  to service_role;
