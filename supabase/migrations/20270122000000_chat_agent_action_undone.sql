-- ============================================================
-- An undo leaves a mark on the audit (#1446)
--
-- The digest of a scheduled run offers an undo for each effect whose old value
-- the audit row actually named. When the member confirms one, the effect goes
-- back and the row that recorded it must say so: `applied` -> `undone`. The
-- status is text with an inline CHECK, so widening it replaces that constraint
-- only; no existing row changes. The member's client still cannot move an
-- applied row — the undo is written by the service role, as proposals are.
--
-- Rollback:
--   alter table public.chat_agent_actions drop constraint if exists chat_agent_actions_status_check;
--   alter table public.chat_agent_actions
--     add constraint chat_agent_actions_status_check
--       check (status in ('proposed', 'confirmed', 'rejected', 'applied', 'failed'));
--   -- and restore private.guard_chat_agent_action() from the previous migration.
-- ============================================================

alter table public.chat_agent_actions
  drop constraint if exists chat_agent_actions_status_check;

alter table public.chat_agent_actions
  add constraint chat_agent_actions_status_check
    check (status in ('proposed', 'confirmed', 'rejected', 'applied', 'failed', 'undone'));

-- The immutability rules stay exactly as they were; only one new transition is
-- legal. A row cannot be undone twice, and an undo never rewrites its arguments.
create or replace function private.guard_chat_agent_action()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'a resolved action is the audit' using errcode = '42501';
  end if;

  if new.conversation_id <> old.conversation_id
     or new.message_id <> old.message_id
     or new.tool <> old.tool
     or new.args <> old.args
     or new.created_at <> old.created_at
     or new.tier is distinct from old.tier
     or new.grant_id is distinct from old.grant_id then
    raise exception 'a proposal is immutable once written' using errcode = '42501';
  end if;

  if not (
    new.status = old.status
    or (old.status = 'proposed' and new.status in ('confirmed', 'rejected'))
    or (old.status = 'confirmed' and new.status in ('applied', 'failed'))
    or (old.status = 'applied' and new.status = 'undone')
  ) then
    raise exception 'action already resolved' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_chat_agent_action() from public, anon, authenticated;
