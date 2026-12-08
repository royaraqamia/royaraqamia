-- An assistant thread that never got its first message is a row a failed first
-- send can leave behind: the draft mints the conversation before it can upload
-- its files, and the turn may then be refused (ADR-0242's amendment). Both list
-- reads refuse a conversation with no visible message and the cap counts only
-- chats with one, so the row is unreachable and costs nothing — but it is not
-- absent, and nothing ever removes it.
--
-- This is the backstop, on the same daily clock as the attachment sweep. It
-- deletes only a conversation that is `agent`, not a pending request, older
-- than the caller's cutoff, and carries nothing any other row depends on. The
-- dependency check is the one-off cleanup's predicate; the kind is narrowed to
-- `agent` because only the draft mints a thread before anyone has written in
-- it, while an accepted direct thread that has not been written in yet belongs
-- to two people and is theirs to keep. A thread with an action, a turn, a
-- render or a memory is kept even without a message: its work may still land.
--
-- The cutoff is the safety rail, not a grace period for the UI. A first send
-- lives for seconds; a day-old empty thread is abandoned. The row is locked and
-- re-checked before the delete, so a send that began after the candidate read
-- wins and `SKIP LOCKED` never waits on it.
--
-- Rollback:
--   revoke execute on function public.chat_thread_sweep_empty(timestamptz, integer) from service_role;
--   drop function if exists public.chat_thread_sweep_empty(timestamptz, integer);
--   drop function if exists private.chat_thread_is_empty(uuid);
--   drop index if exists public.idx_agent_memories_thread;

-- The predicate's one unindexed arm. Thread memories are few today, but the
-- sweep is a scheduled scan and the unique fact index leads with `user_id`.
create index if not exists idx_agent_memories_thread
  on public.agent_memories (thread_id)
  where thread_id is not null;

-- The emptiness rule in one place, so the candidate read and the lock's
-- re-check cannot drift. It is the one-off cleanup's predicate, verbatim.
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
         );
$$;

revoke all on function private.chat_thread_is_empty(uuid) from public, anon, authenticated;

-- One bounded page, so the daily job's timeout is a page size rather than a
-- backlog. The service loops until a page comes back short.
create or replace function public.chat_thread_sweep_empty(
  p_older_than timestamptz,
  p_limit integer
)
returns table (deleted integer)
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_ids uuid[];
  v_deleted integer := 0;
begin
  if p_older_than is null then
    raise exception 'a cutoff is required';
  end if;

  select array_agg(candidate.id)
    into v_ids
    from (
      select c.id
        from public.chat_conversations c
       where c.kind = 'agent'
         and c.status <> 'requested'
         and c.created_at < p_older_than
         and private.chat_thread_is_empty(c.id)
       order by c.created_at
       limit least(greatest(coalesce(p_limit, 500), 1), 1000)
    ) candidate;

  if v_ids is null then
    return query select 0;
    return;
  end if;

  -- A send that began after the candidate read must win: lock the candidates,
  -- then re-check with a fresh snapshot. `SKIP LOCKED` leaves a row another
  -- transaction is already writing to; the age floor keeps a live first send
  -- out of the candidate set in the first place.
  select array_agg(locked_rows.id)
    into v_ids
    from (
      select c.id
        from public.chat_conversations c
       where c.id = any(v_ids)
         and c.kind = 'agent'
         and c.status <> 'requested'
         and c.created_at < p_older_than
         and private.chat_thread_is_empty(c.id)
       for update skip locked
    ) locked_rows;

  if v_ids is null then
    return query select 0;
    return;
  end if;

  delete from public.chat_conversations c
   where c.id = any(v_ids);
  get diagnostics v_deleted = row_count;
  return query select v_deleted;
end;
$$;

revoke all on function public.chat_thread_sweep_empty(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.chat_thread_sweep_empty(timestamptz, integer)
  to service_role;
