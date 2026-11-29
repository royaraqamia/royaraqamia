-- ============================================================
-- A turn outlives its request (ADR-0233, #2009)
--
-- The POST now writes the question, reserves the allowance and opens a `queued`
-- turn. A runner process in the same image claims it and executes the same
-- generator the request used to own. The reader no longer rides that response:
-- it tails the events the runner writes, by cursor, so a closed tab is only a
-- closed reader.
--
-- Three rows carry the change:
--
--   1. `agent_turns` gains `queued` and `cancelled`, a one-open-turn-per-thread
--      constraint (the advisory lock at claim time is belt and braces), and the
--      payload the runner needs when the request is long gone.
--   2. `agent_turn_events` is the coalesced buffer. The runner writes at most
--      one text row per 1.5 seconds and one row per discrete event, and the
--      member reads it through the same chat membership helper the messages use.
--   3. `chat_messages.turn_id` makes the answer idempotent: a resumed turn finds
--      the row the first runner wrote instead of posting a second answer.
--
-- No session is stored here. A worker mints its own for the length of a turn
-- (`docs/security.md`, ADR-0023's amendment).
--
-- Rollback:
--   select cron.unschedule('agent-turn-events-prune');
--   drop function if exists public.prune_agent_turn_events();
--   drop function if exists private.agent_turn_is_mine(uuid);
--   drop function if exists public.claim_queued_agent_turn();
--   create or replace function public.wake_agent_turns() returns void language sql as $$ select 1 $$;
--   drop table if exists public.agent_turn_events;
--   alter table public.chat_messages drop column if exists turn_id;
--   alter table public.chat_conversations
--     drop column if exists turn_phase, drop column if exists turn_phase_since;
--   alter table public.agent_turns
--     drop column if exists attachments, drop column if exists screen,
--     drop column if exists client_id, drop column if exists started_at;
-- ============================================================

-- ------------------------------------------------------------
-- The turn row: queued, claimed, and one at a time per thread
-- ------------------------------------------------------------

alter table public.agent_turns
  add column if not exists attachments jsonb,
  add column if not exists screen jsonb,
  add column if not exists client_id text,
  add column if not exists started_at timestamptz;

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'agent_turns_state') then
    alter table public.agent_turns drop constraint agent_turns_state;
  end if;
  alter table public.agent_turns
    add constraint agent_turns_state
      check (state in ('queued', 'running', 'settled', 'failed', 'cancelled'));
end;
$$;

comment on column public.agent_turns.attachments is
  'The files the member sent with the question. The runner reads them into the same prompt parts the request used to build.';
comment on column public.agent_turns.screen is
  'Where the question was asked (ADR-0181 decision 5). Written by the POST, read by the first claim, cleared when the turn settles, fails or is cancelled; never logged and never read again (see 20270201000000_turn_screen_retention.sql).';

-- The refusal a second send reads: there is already a turn open in this thread.
-- A unique partial index is the durable form of the advisory lock; it survives a
-- deploy between the check and the insert in a way a session-scoped lock cannot.
create unique index if not exists agent_turns_one_open_per_thread
  on public.agent_turns (conversation_id)
  where state in ('queued', 'running');

drop index if exists public.idx_agent_turns_unfinished;
create index if not exists idx_agent_turns_unfinished
  on public.agent_turns (created_at)
  where state in ('queued', 'running');

-- ------------------------------------------------------------
-- The claim: one runner, one queued turn
-- ------------------------------------------------------------

create or replace function public.claim_queued_agent_turn()
returns setof public.agent_turns
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_turn   public.agent_turns;
  v_thread uuid;
begin
  select t.* into v_turn
    from public.agent_turns t
   where t.state = 'queued'
   order by t.created_at, t.id
   for update skip locked
   limit 1;

  if v_turn.id is null then
    return;
  end if;

  -- Turns in one conversation serialise. The unique partial index above makes
  -- this an invariant rather than a race; the lock also holds off a concurrent
  -- claim on a second thread of the same member's turn batch.
  v_thread := v_turn.conversation_id;
  perform pg_advisory_xact_lock(hashtext(v_thread::text));

  return query
    update public.agent_turns t
       set state = 'running',
           claimed_at = now(),
           started_at = coalesce(t.started_at, now()),
           resumes = t.resumes + 1
     where t.id = v_turn.id
       and t.state = 'queued'
    returning t.*;
end;
$$;

revoke all on function public.claim_queued_agent_turn() from public, anon, authenticated;
grant execute on function public.claim_queued_agent_turn() to service_role;

comment on function public.claim_queued_agent_turn() is
  'Claims the oldest queued turn. FOR UPDATE SKIP LOCKED makes two runners take two different turns; the advisory lock serialises a thread.';

-- ------------------------------------------------------------
-- The event buffer
-- ------------------------------------------------------------

create table if not exists public.agent_turn_events (
  seq        bigint generated always as identity primary key,
  turn_id    uuid not null references public.agent_turns (id) on delete cascade,
  kind       text not null,
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint agent_turn_events_kind check (
    kind in ('question', 'delta', 'sources', 'visual', 'media', 'tool_start', 'tool',
             'proposal', 'done', 'error', 'phase')
  )
);

-- The replay read is always "this turn, after this cursor", never a scan of the
-- whole buffer. seq is global, so a Last-Event-ID means the same thing to every
-- reader and a late reconnect cannot be sent another turn's tail.
create index if not exists idx_agent_turn_events_turn_seq
  on public.agent_turn_events (turn_id, seq);

comment on table public.agent_turn_events is
  'The coalesced event buffer a turn is tailed from. The durable answer is the chat_messages row; these rows are pruned 24 hours after settle.';

-- The membership helper reads `agent_turns`, which has no member policy on
-- purpose. The check therefore runs as a security definer over the same helper
-- the messages' read policy uses, so the buffer is not a second read path
-- around ADR-0113.
create or replace function private.agent_turn_is_mine(p_turn_id uuid)
returns boolean
language sql
stable
security definer
set search_path = 'public', 'private'
as $$
  select exists (
    select 1
      from public.agent_turns t
     where t.id = p_turn_id
       and private.chat_has_conversation_access(t.conversation_id, (select auth.uid()))
  );
$$;

revoke all on function private.agent_turn_is_mine(uuid) from public, anon;
grant execute on function private.agent_turn_is_mine(uuid) to authenticated;

alter table public.agent_turn_events enable row level security;

drop policy if exists "Members read their turn events" on public.agent_turn_events;
create policy "Members read their turn events"
  on public.agent_turn_events for select
  to authenticated
  using ( private.agent_turn_is_mine(turn_id) );

revoke all on public.agent_turn_events from anon;
grant select on public.agent_turn_events to authenticated;
grant all on public.agent_turn_events to service_role;

-- A bounded sweep: only turns that settled more than a day ago lose their
-- events, and the answer they point at is never touched.
create or replace function public.prune_agent_turn_events()
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_deleted integer;
begin
  with gone as (
    delete from public.agent_turn_events e
      using public.agent_turns t
     where e.turn_id = t.id
       and t.state in ('settled', 'failed', 'cancelled')
       and t.settled_at < now() - interval '24 hours'
    returning e.seq
  )
  select count(*) into v_deleted from gone;
  return v_deleted;
end;
$$;

revoke all on function public.prune_agent_turn_events() from public, anon, authenticated;
grant execute on function public.prune_agent_turn_events() to service_role;

-- ------------------------------------------------------------
-- One answer per turn
-- ------------------------------------------------------------

alter table public.chat_messages
  add column if not exists turn_id uuid references public.agent_turns (id) on delete set null;

create unique index if not exists chat_messages_turn_id_key
  on public.chat_messages (turn_id)
  where turn_id is not null;

comment on column public.chat_messages.turn_id is
  'The turn that wrote this answer. Unique per turn, so a runner that came back after a crash cannot post the reply twice (ADR-0233 decision 5).';

-- ------------------------------------------------------------
-- The projected phase the list and the thread draw
-- ------------------------------------------------------------

alter table public.chat_conversations
  add column if not exists turn_phase text,
  add column if not exists turn_phase_since timestamptz;

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'chat_conversations_turn_phase') then
    alter table public.chat_conversations drop constraint chat_conversations_turn_phase;
  end if;
  alter table public.chat_conversations
    add constraint chat_conversations_turn_phase
      check (turn_phase is null or turn_phase in ('waiting', 'running'));
end;
$$;

create index if not exists idx_chat_conversations_turn_phase
  on public.chat_conversations (turn_phase)
  where turn_phase is not null;

comment on column public.chat_conversations.turn_phase is
  'The phase the list and the thread draw. Projected by the turn service, never inferred from a member read of agent_turns.';

-- The projection is maintained where the state changes, not in whichever caller
-- happened to settle the turn. A runner crash, a member's stop and the stale
-- wake all clear the phase through the same row update.
create or replace function private.project_turn_phase()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if new.state = 'running' and old.state = 'queued' then
    update public.chat_conversations
       set turn_phase = 'running', turn_phase_since = now()
     where id = new.conversation_id;
  elsif new.state in ('settled', 'failed', 'cancelled')
        and old.state is distinct from new.state then
    update public.chat_conversations
       set turn_phase = null, turn_phase_since = null
     where id = new.conversation_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_agent_turns_project_phase on public.agent_turns;
create trigger trg_agent_turns_project_phase
  after update of state on public.agent_turns
  for each row execute function private.project_turn_phase();

-- ------------------------------------------------------------
-- The wake is now a sweep, not a second execution path
-- ------------------------------------------------------------

-- A long-lived worker polls `claim_queued_agent_turn`, so the minute wake no
-- longer has to POST a turn into the web process. It fails a turn whose runner
-- never came back and says so on the row and in the buffer, which is what
-- "every path writes a terminal state" means (#1990's defect, removed rather
-- than repeated).
create or replace function public.wake_agent_turns()
returns void
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  with stale as (
    update public.agent_turns
       set state = 'failed',
           error = 'تعذّر إكمال الردّ. حاول مرّة أخرى.',
           settled_at = now()
     where state in ('queued', 'running')
       and coalesce(claimed_at, created_at) < now() - interval '10 minutes'
    returning id, conversation_id
  )
  insert into public.agent_turn_events (turn_id, kind, payload)
  select s.id, 'error', jsonb_build_object('error', 'تعذّر إكمال الردّ. حاول مرّة أخرى.')
    from stale s;

  update public.chat_conversations c
     set turn_phase = null,
         turn_phase_since = null
    from public.agent_turns t
   where t.conversation_id = c.id
     and t.state in ('failed', 'settled', 'cancelled')
     and t.settled_at > now() - interval '2 minutes'
     and c.turn_phase is not null;
end;
$$;

revoke all on function public.wake_agent_turns() from public, anon, authenticated;

do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'agent-turn-events-prune') then
    perform cron.schedule(
      'agent-turn-events-prune',
      '0 3 * * *',
      $$select public.prune_agent_turn_events()$$
    );
  end if;
end;
$do$;
