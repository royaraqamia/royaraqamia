-- Assertions for the member-readable turn event buffer and its tail wake
-- (#2635, ADR-0292).
--
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The turn stream now subscribes to Realtime INSERTs on `agent_turn_events`,
-- and its fallback reads the buffer plus the turn state through one RPC. The
-- table already carries the ADR-0233 membership policy; this pins that a
-- non-member cannot read another member's events through it, that the table is
-- published, and that the tail RPC is service-role only.

begin;

create extension if not exists pgtap;

select plan(13);

-- ---------------------------------------------------------------------------
-- Fixtures: one member's turn in their thread, and an outsider
-- ---------------------------------------------------------------------------

set local session_replication_role = replica;

insert into public.users (id, email, username)
values
  (
    '00000000-0000-0000-0000-000002635101',
    'turn-owner@example.invalid',
    'turn-owner'
  ),
  (
    '00000000-0000-0000-0000-000002635102',
    'turn-outsider@example.invalid',
    'turn-outsider'
  );
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);

insert into public.chat_conversations (id, kind, status, created_by)
values (
  '00000000-0000-0000-0000-000002635201',
  'direct',
  'active',
  '00000000-0000-0000-0000-000002635101'
);

insert into public.chat_participants (conversation_id, user_id, role, status)
values (
  '00000000-0000-0000-0000-000002635201',
  '00000000-0000-0000-0000-000002635101',
  'owner',
  'active'
);

insert into public.agent_turns (id, conversation_id, member_id, state)
values (
  '00000000-0000-0000-0000-000002635301',
  '00000000-0000-0000-0000-000002635201',
  '00000000-0000-0000-0000-000002635101',
  'running'
);

insert into public.agent_turn_events (turn_id, kind, payload)
values (
  '00000000-0000-0000-0000-000002635301',
  'delta',
  '{"type":"delta","text":"جزء من الجواب"}'::jsonb
);

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Grants, policy, publication and the service-role tail RPC
-- ---------------------------------------------------------------------------

select ok(
  has_table_privilege('authenticated', 'public.agent_turn_events', 'select'),
  'authenticated keeps the table-wide SELECT grant constrained by RLS'
);

select ok(
  not has_table_privilege('anon', 'public.agent_turn_events', 'select'),
  'anon cannot read the event buffer'
);

select ok(
  not has_table_privilege('authenticated', 'public.agent_turn_events', 'insert'),
  'authenticated cannot write the event buffer'
);

select ok(
  exists (
    select 1
      from pg_policies
     where schemaname = 'public'
       and tablename = 'agent_turn_events'
       and policyname = 'Members read their turn events'
       and cmd = 'SELECT'
  ),
  'Members read their turn events policy is the read path'
);

select ok(
  exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'agent_turn_events'
  ),
  'agent_turn_events is published to supabase_realtime'
);

select ok(
  has_function_privilege(
    'service_role',
    'public.read_agent_turn_tail(uuid, bigint, integer)',
    'execute'
  ),
  'service_role can execute the one-round-trip tail RPC'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.read_agent_turn_tail(uuid, bigint, integer)',
    'execute'
  ),
  'authenticated cannot execute the tail RPC'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.read_agent_turn_tail(uuid, bigint, integer)',
    'execute'
  ),
  'anon cannot execute the tail RPC'
);

-- ---------------------------------------------------------------------------
-- A member reads their own turn's events; a non-member reads none
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000002635101')::text,
  true
);

set local role authenticated;

select is(
  (
    select count(*)::integer
      from public.agent_turn_events
     where turn_id = '00000000-0000-0000-0000-000002635301'
  ),
  1,
  'a member reads the events of a turn in their own thread'
);

reset role;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000002635102')::text,
  true
);

set local role authenticated;

select is(
  (select count(*)::integer from public.agent_turn_events),
  0,
  'a non-member reads no events from another member''s turn'
);

select throws_ok(
  $$
    insert into public.agent_turn_events (turn_id, kind, payload)
    values (
      '00000000-0000-0000-0000-000002635301',
      'delta',
      '{"type":"delta","text":"مُلفَّق"}'::jsonb
    )
  $$,
  '42501',
  null,
  'a signed-in member cannot write the event buffer through the Data API'
);

reset role;

-- ---------------------------------------------------------------------------
-- The service role reads the tail and state in one call
-- ---------------------------------------------------------------------------

set local role service_role;

select is(
  (
    select events -> 0 ->> 'kind'
      from public.read_agent_turn_tail(
        '00000000-0000-0000-0000-000002635301',
        0,
        500
      )
  ),
  'delta',
  'the tail RPC returns the buffered event'
);

select is(
  (
    select turn_state
      from public.read_agent_turn_tail(
        '00000000-0000-0000-0000-000002635301',
        0,
        500
      )
  ),
  'running',
  'the tail RPC returns the turn state beside the events'
);

reset role;

select * from finish();

rollback;
