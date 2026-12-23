-- ============================================================
-- The assistant's projected phase is the real live state
--
-- ADR-0233 projected only `waiting` / `running`: the queue and the worker
-- claim. The reader now draws what the model is genuinely doing — thinking,
-- typing or a named tool — and never a queue wait. The conversation column
-- carries that phase as compact JSON so the list and the thread read the same
-- truth after a reload or on another device. The old trigger set `running` on
-- claim; the runner now projects each real phase itself, and a terminal state
-- still clears the column.
--
-- Rollback:
--   update public.chat_conversations set turn_phase = null, turn_phase_since = null
--     where turn_phase is not null;
--   alter table public.chat_conversations
--     add constraint chat_conversations_turn_phase
--     check (turn_phase is null or turn_phase in ('waiting', 'running'));
--   create or replace function private.project_turn_phase() ...
-- ============================================================

alter table public.chat_conversations
  drop constraint if exists chat_conversations_turn_phase;

update public.chat_conversations
   set turn_phase = '{"kind":"thinking"}'
 where turn_phase = 'running';

update public.chat_conversations
   set turn_phase = null,
       turn_phase_since = null
 where turn_phase = 'waiting';

comment on column public.chat_conversations.turn_phase is
  'The live phase the list and the thread draw, as JSON for ChatAgentPhase (thinking, typing, tool). Projected by the turn service; null when idle or queued.';

create or replace function private.project_turn_phase()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if new.state in ('settled', 'failed', 'cancelled')
     and old.state is distinct from new.state then
    update public.chat_conversations
       set turn_phase = null,
           turn_phase_since = null
     where id = new.conversation_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_agent_turns_project_phase on public.agent_turns;
create trigger trg_agent_turns_project_phase
after update of state on public.agent_turns
for each row execute function private.project_turn_phase();
