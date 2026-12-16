-- ============================================================
-- Publish agent_turns for the turn-worker wake (ADR-0286)
--
-- The long-lived turn worker used to poll `claim_queued_agent_turn` every 15
-- seconds when idle: 240 PostgREST requests an hour even when nobody was
-- waiting, which made it the largest fixed source of Supabase log ingestion on
-- the Free plan. Realtime only streams `postgres_changes` for tables in the
-- `supabase_realtime` publication, so this adds `agent_turns` for INSERTs.
--
-- Why this is safe: the table has RLS on, no policy and no grants to anon or
-- authenticated — only the service role can read or write it. The turn worker
-- subscribes with the service role, which bypasses RLS, so no member client
-- can see another member's turns through Realtime.
--
-- The loop refuses a table whose RLS is off and skips a table that is absent
-- (a branch built before the create file), so it is safe to re-run anywhere.
-- Replica identity stays at its default: only INSERT needs to wake the worker.
--
-- Rollback:
--   alter publication supabase_realtime drop table public.agent_turns;
-- ============================================================

do $$
declare
  target_has_rls boolean;
begin
  select c.relrowsecurity
    into target_has_rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'agent_turns';

  if target_has_rls is null then
    raise notice 'public.agent_turns is not in this database; skipping it';
    return;
  end if;

  if not target_has_rls then
    raise exception
      'Refusing to publish public.agent_turns to Realtime: row level security is off';
  end if;

  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'agent_turns'
  ) then
    alter publication supabase_realtime add table public.agent_turns;
  end if;
end $$;
