-- ============================================================
-- The chats badge and the thread list read a range, not a history
--
-- `chat_unread_totals()` (the bar's badge) and `list_chat_threads()` (the
-- `/chats` list) count each thread's unread with a correlated `count(*)` whose
-- only index condition was `conversation_id`. `created_at > me.last_read_at`
-- never became a range because the SELECT policy on `chat_messages` is a
-- per-row `private.chat_is_participant(...)` call: the planner will not push a
-- range into an index under a security qual, so every badge and every list read
-- walked the member's whole message history, and the policy walked
-- `chat_participants` once per message (#2393).
--
-- Two changes remove both costs:
--
--   * `public.chat_thread_unread()` counts one thread behind SECURITY DEFINER,
--     with the membership check as an uncorrelated one-time filter, so the
--     partial index `idx_chat_messages_unread (conversation_id, created_at)
--     WHERE deleted_at IS NULL` takes `created_at > last_read_at` as an index
--     condition. Both aggregate reads call it once per thread, so the work is
--     proportional to the unread rows, not to the thread's length.
--   * `Members read their messages` becomes a membership set computed once per
--     query (`private.chat_member_conversations()`), instead of a function call
--     per message row. It is the same rule: an `active` participant of an
--     `active` conversation.
--
-- Neither helper takes a user id: both read `auth.uid()`, so a definer body
-- cannot be pointed at somebody else's rows, and `chat_thread_unread` still
-- requires live membership of the thread it is asked about. It lives in
-- `public` rather than `private` because an invoker SQL function body is parsed
-- with the caller's rights, and `authenticated` holds no `USAGE` on `private`;
-- a policy expression resolves its own function at creation time, which is why
-- the membership helper can stay private. Its only output is the caller's own
-- count, so the extra reach costs no visibility.
--
-- Rollback:
--   re-run the `Members read their messages` policy from
--     20261103090000_chats.sql;
--   re-run the bodies of public.chat_unread_totals() from
--     20270215000000_chat_unread_totals.sql and of
--     public.list_chat_threads(integer, timestamptz, uuid) from
--     20270307000000_chat_drafts.sql;
--   drop function if exists public.chat_thread_unread(uuid, timestamptz);
--   drop function if exists private.chat_member_conversations();
-- ============================================================

create function private.chat_member_conversations()
returns setof uuid
language sql
stable
security definer
set search_path = 'public'
as $$
  select p.conversation_id
    from public.chat_participants p
    join public.chat_conversations c on c.id = p.conversation_id
   where p.user_id = (select auth.uid())
     and p.status = 'active'
     and c.status = 'active';
$$;

revoke all on function private.chat_member_conversations() from public, anon;
grant execute on function private.chat_member_conversations() to authenticated;

-- The policy is the one place the visibility rule lives; the helper above is
-- the same rule, evaluated once for the whole statement.
drop policy if exists "Members read their messages" on public.chat_messages;
create policy "Members read their messages"
  on public.chat_messages
  for select
  to authenticated
  using (
    (select auth.uid()) is not null
    and chat_messages.conversation_id in (
      select conversation_id
        from private.chat_member_conversations() as visible(conversation_id)
    )
  );

-- One thread's unread count, as the only reader that may look past the policy.
-- `p_last_read_at` comes from the caller's own roster row; the membership test
-- is uncorrelated with `m`, so it runs once and the range still reaches the
-- index.
create function public.chat_thread_unread(
  p_conversation_id uuid,
  p_last_read_at timestamptz
)
returns integer
language sql
stable
security definer
set search_path = 'public'
as $$
  select count(*)::integer
    from public.chat_messages m
   where m.conversation_id = p_conversation_id
     and m.deleted_at is null
     and m.created_at > coalesce(p_last_read_at, '-infinity'::timestamptz)
     and m.sender_id is distinct from (select auth.uid())
     and exists (
       select 1
         from public.chat_participants p
         join public.chat_conversations c on c.id = p.conversation_id
        where p.conversation_id = p_conversation_id
          and p.user_id = (select auth.uid())
          and p.status = 'active'
          and c.status = 'active'
     );
$$;

revoke all on function public.chat_thread_unread(uuid, timestamptz) from public, anon;
grant execute on function public.chat_thread_unread(uuid, timestamptz) to authenticated;

-- The badge: the same two numbers from one pass, now one bounded count per
-- thread. A thread the caller cannot read (a pending or declined request)
-- counts zero, exactly as the policy made it count zero before.
create or replace function public.chat_unread_totals()
returns table (messages integer, conversations integer)
language sql
stable
security invoker
set search_path = 'public'
as $$
  with per_thread as (
    select me.conversation_id,
           public.chat_thread_unread(me.conversation_id, me.last_read_at) as unread
      from public.chat_participants me
     where me.user_id = (select auth.uid())
       and me.status in ('requested', 'invited', 'active', 'declined')
  )
  select coalesce(sum(unread), 0)::integer,
         coalesce(count(*) filter (where unread > 0), 0)::integer
    from per_thread;
$$;

-- The list's own per-row count, from the same definition so the badge and the
-- row can never disagree about a thread.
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
    public.chat_thread_unread(c.id, me.last_read_at),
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
