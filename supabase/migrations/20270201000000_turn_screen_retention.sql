-- The page snapshot is a one-turn mailbox, not a memory (#2040, ADR-0181 d.5).
--
-- The POST writes the snapshot on the turn row so the runner can see the page
-- the question was asked from. The row is not a record of where the member has
-- been: on the transition to a terminal state the copy is cleared, on every
-- path -- settled, failed, cancelled, and the wake that fails a stranded turn
-- in SQL. Only the first claim reads it (ADR-0181, decision 5).
--
-- Rollback:
--   drop trigger if exists trg_agent_turns_prune_screen on public.agent_turns;
--   drop function if exists private.prune_turn_screen();
--   comment on column public.agent_turns.screen is
--     'Where the question was asked (ADR-0181), kept for the runner that starts this turn. A resumed turn does not re-read it.';
--   -- rows already terminal keep screen = null after a rollback

comment on column public.agent_turns.screen is
  'Where the question was asked (ADR-0181 decision 5). Written by the POST, read by the first claim, cleared when the turn settles, fails or is cancelled; never logged and never read again.';

create or replace function private.prune_turn_screen()
returns trigger
language plpgsql
set search_path = 'public'
as $$
begin
  if new.state in ('settled', 'failed', 'cancelled')
     and old.state not in ('settled', 'failed', 'cancelled') then
    new.screen := null;
  end if;
  return new;
end;
$$;

comment on function private.prune_turn_screen() is
  'Clears the turn''s page snapshot on the transition to a terminal state, whichever path wrote it (ADR-0181 decision 5).';

drop trigger if exists trg_agent_turns_prune_screen on public.agent_turns;
create trigger trg_agent_turns_prune_screen
  before update of state on public.agent_turns
  for each row execute function private.prune_turn_screen();

-- The sweep for rows that were already terminal before this migration ran.
-- Production held none with a snapshot when this was written; the statement is
-- what makes the rule true on a deployment that does.
update public.agent_turns
   set screen = null
 where state in ('settled', 'failed', 'cancelled')
   and screen is not null;
