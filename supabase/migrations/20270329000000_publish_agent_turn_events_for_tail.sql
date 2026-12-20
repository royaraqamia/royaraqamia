-- ============================================================
-- Publish agent_turn_events and read the member tail in one RPC
--
-- The member-facing turn stream used to poll Postgres twice every 800 ms for
-- the whole life of a turn: one select after the cursor on `agent_turn_events`
-- and one `findTurn` select on `agent_turns`. That is roughly 198 queries per
-- turn at the measured average, and 1,650 for a failed turn's ten-minute
-- ceiling. The worker already wakes on a Realtime INSERT (ADR-0286); the reader
-- gets the same push-driven tail (ADR-0292).
--
-- Realtime only streams `postgres_changes` for tables in the
-- `supabase_realtime` publication, so this adds `agent_turn_events` for INSERTs
-- filtered by `turn_id`. The table already has RLS on and a member-read policy
-- from ADR-0233; the server's reader subscribes with the service role, which
-- bypasses RLS, so no member client can see another member's events.
--
-- The fallback read (a disconnected socket, or a missed event) fetches the
-- turn's events after the cursor and its state in one round trip, so even the
-- safety net is one query per wake instead of two.
--
-- Rollback:
--   drop function if exists public.read_agent_turn_tail(uuid, bigint, integer);
--   alter publication supabase_realtime drop table public.agent_turn_events;
-- ============================================================

do $$
declare
  target_has_rls boolean;
begin
  select c.relrowsecurity
    into target_has_rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'agent_turn_events';

  if target_has_rls is null then
    raise notice 'public.agent_turn_events is not in this database; skipping it';
    return;
  end if;

  if not target_has_rls then
    raise exception
      'Refusing to publish public.agent_turn_events to Realtime: row level security is off';
  end if;

  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'agent_turn_events'
  ) then
    alter publication supabase_realtime add table public.agent_turn_events;
  end if;
end $$;

create or replace function public.read_agent_turn_tail(
  p_turn_id uuid,
  p_after_seq bigint default 0,
  p_limit integer default 500
)
returns table (
  events jsonb,
  turn_state text
)
language sql
stable
security definer
set search_path = 'public'
as $$
  select
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'seq', e.seq,
            'turn_id', e.turn_id,
            'kind', e.kind,
            'payload', e.payload,
            'created_at', e.created_at
          )
          order by e.seq
        )
          from (
            select ev.seq, ev.turn_id, ev.kind, ev.payload, ev.created_at
              from public.agent_turn_events ev
             where ev.turn_id = p_turn_id
               and ev.seq > p_after_seq
             order by ev.seq
             limit greatest(1, least(coalesce(p_limit, 500), 1000))
          ) e
      ),
      '[]'::jsonb
    ) as events,
    (select t.state from public.agent_turns t where t.id = p_turn_id) as turn_state;
$$;

revoke all on function public.read_agent_turn_tail(uuid, bigint, integer)
  from public, anon, authenticated;
grant execute on function public.read_agent_turn_tail(uuid, bigint, integer) to service_role;

comment on function public.read_agent_turn_tail(uuid, bigint, integer) is
  'The turn stream fallback: events after a cursor and the turn state in one round trip. Service role only.';
