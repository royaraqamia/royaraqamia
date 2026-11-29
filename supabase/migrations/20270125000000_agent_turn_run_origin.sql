-- ============================================================
-- A scheduled run's turn says it is a run (ADR-0184 decision 3,
-- ADR-0233, #1447)
--
-- A run is the same turn loop with a synthetic context. It writes the
-- same turn row a watched question does, with `origin = 'run'` so an
-- operator reading the table can tell the two apart. The sweep that
-- writes a run row owns it outright: the row is created `running`, never
-- `queued`, so the durable turn runner cannot execute it a second time.
--
-- Rollback:
--   alter table public.agent_turns drop constraint if exists agent_turns_origin;
--   alter table public.agent_turns drop column if exists origin;
-- ============================================================

alter table public.agent_turns
  add column if not exists origin text not null default 'member';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'agent_turns_origin') then
    alter table public.agent_turns
      add constraint agent_turns_origin check (origin in ('member', 'run'));
  end if;
end;
$$;

comment on column public.agent_turns.origin is
  'Who opened the turn: a member at their screen, or an unattended scheduled run (ADR-0184). A run row is created running, never queued, so no other runner can execute it twice.';

create index if not exists idx_agent_turns_origin
  on public.agent_turns (origin, created_at desc)
  where origin = 'run';

-- A run occupies its own thread only for the length of the sweep. It must not
-- stop the member asking a question while it works, so run rows stay outside
-- the one-open-turn-per-thread invariant (ADR-0233).
drop index if exists public.agent_turns_one_open_per_thread;
create unique index agent_turns_one_open_per_thread
  on public.agent_turns (conversation_id)
  where state in ('queued', 'running') and coalesce(origin, 'member') = 'member';
