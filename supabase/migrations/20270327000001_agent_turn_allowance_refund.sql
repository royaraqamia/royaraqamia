-- ============================================================
-- A failed turn gives its reserved allowance back (ADR-0233)
--
-- The POST reserves a turn on usage_events before the worker claims the row.
-- A failed or cancelled turn is terminal: its count has to be released, and a
-- turn that spent a purchased top-up restores it through release_usage. The
-- event id is kept on the turn row so the trigger can release the exact count
-- on every terminal failure path, including the stale-turn sweep that updates
-- the row inside the database.
--
-- Rollback:
--   drop trigger if exists trg_agent_turns_release_allowance on public.agent_turns;
--   drop function if exists private.release_failed_turn_allowance();
--   alter table public.agent_turns drop column if exists usage_event_id;
-- ============================================================

alter table public.agent_turns
  add column if not exists usage_event_id uuid;

comment on column public.agent_turns.usage_event_id is
  'The usage_events row reserved by the POST; released by the trigger when the turn fails or is cancelled (ADR-0233).';

create or replace function private.release_failed_turn_allowance()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if new.state in ('failed', 'cancelled')
     and old.state in ('queued', 'running')
     and new.usage_event_id is not null then
    perform public.release_usage(new.usage_event_id, new.member_id);
    new.usage_event_id := null;
  end if;
  return new;
end;
$$;

revoke all on function private.release_failed_turn_allowance() from public, anon, authenticated;

drop trigger if exists trg_agent_turns_release_allowance on public.agent_turns;
create trigger trg_agent_turns_release_allowance
  before update of state on public.agent_turns
  for each row execute function private.release_failed_turn_allowance();

comment on function private.release_failed_turn_allowance() is
  'Releases the usage_events row reserved for a turn when the turn becomes failed or cancelled (ADR-0233).';
