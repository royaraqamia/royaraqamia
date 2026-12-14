-- Assertions for the maintained usage counters (#2528).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The append-only ledger is the source of truth; `usage_counters` is the meter
-- every admission and account read uses. These assertions pin that the member
-- and project rows stay equal to the ledger after a recorded turn, a duplicate
-- replay and a release (refund), that the allowance reads the counters, that a
-- rebuild repairs drift, and that the project cap refuses from the counter row.

begin;

create extension if not exists pgtap;

select plan(16);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

select set_config('test.member', '00000000-0000-0000-0000-00000000aa01', true);
select set_config('test.other', '00000000-0000-0000-0000-00000000aa02', true);

set local session_replication_role = replica;

insert into public.users (id, email, username, is_admin)
values
  ('00000000-0000-0000-0000-00000000aa01', 'counters-one@example.invalid', 'counters-one', false),
  ('00000000-0000-0000-0000-00000000aa02', 'counters-two@example.invalid', 'counters-two', false);
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- A recorded turn writes the member and project rows for both windows
-- ---------------------------------------------------------------------------

select set_config(
  'test.turn',
  public.record_usage(
    'chat.agent.turn',
    '00000000-0000-0000-0000-00000000aa01'::uuid,
    null,
    null,
    null,
    'usage-counters-turn'
  )::text,
  true
);

select ok(
  (current_setting('test.turn')::jsonb ->> 'allowed')::boolean,
  'a Free member''s first turn is recorded'
);

select results_eq(
  $$ select c.subject, c.window_name, c.count
       from public.usage_counters c
      where c.action_key = 'chat.agent.turn'
        and c.subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01')
        and (
          (c.window_name = 'daily' and c.window_start = private.damascus_day_start())
          or (c.window_name = 'monthly' and c.window_start = private.window_start('monthly'))
        )
      order by c.subject, c.window_name $$,
  $$
    values
      ('project'::text, 'daily'::text, 1::integer),
      ('project', 'monthly', 1),
      ('u:00000000-0000-0000-0000-00000000aa01', 'daily', 1),
      ('u:00000000-0000-0000-0000-00000000aa01', 'monthly', 1)
  $$,
  'one turn writes a daily and a monthly row for the member and for the project'
);

select is(
  (
    select count(*)::integer
      from public.usage_counters c
     where c.action_key = 'chat.agent.turn'
       and c.subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01')
       and c.count <> (
         select count(*)::integer
           from public.usage_events e
          where e.action_key = c.action_key
            and e.created_at >= c.window_start
            and (
              c.subject = 'project'
              or e.user_id = '00000000-0000-0000-0000-00000000aa01'::uuid
            )
       )
  ),
  0,
  'the member and project counter rows agree with the ledger after record_usage'
);

-- ---------------------------------------------------------------------------
-- A duplicate replay changes neither the ledger nor the counters
-- ---------------------------------------------------------------------------

select ok(
  (
    public.record_usage(
      'chat.agent.turn',
      '00000000-0000-0000-0000-00000000aa01'::uuid,
      null,
      null,
      null,
      'usage-counters-turn'
    ) ->> 'duplicate'
  )::boolean,
  'a replayed turn with the same dedupe key is a duplicate'
);

select is(
  (
    select count(*)::integer
      from public.usage_events e
     where e.action_key = 'chat.agent.turn'
       and e.user_id = '00000000-0000-0000-0000-00000000aa01'::uuid
  ),
  1,
  'the duplicate replay writes no second ledger row'
);

select is(
  (
    select count(*)::integer
      from public.usage_counters c
     where c.action_key = 'chat.agent.turn'
       and c.subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01')
       and c.count <> (
         select count(*)::integer
           from public.usage_events e
          where e.action_key = c.action_key
            and e.created_at >= c.window_start
            and (
              c.subject = 'project'
              or e.user_id = '00000000-0000-0000-0000-00000000aa01'::uuid
            )
       )
  ),
  0,
  'the member and project counters still agree with the ledger after the replay'
);

-- ---------------------------------------------------------------------------
-- A release gives the turn back on both axes
-- ---------------------------------------------------------------------------

select ok(
  public.release_usage(
    (current_setting('test.turn')::jsonb ->> 'eventId')::uuid,
    '00000000-0000-0000-0000-00000000aa01'::uuid
  ),
  'release_usage refunds the recorded turn'
);

select is(
  (
    select coalesce(sum(c.count), 0)::integer
      from public.usage_counters c
     where c.action_key = 'chat.agent.turn'
       and c.subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01')
  ),
  0,
  'the release returns both the member and the project counters to zero'
);

select is(
  (
    select count(*)::integer
      from public.usage_counters c
     where c.action_key = 'chat.agent.turn'
       and c.subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01')
       and c.count <> (
         select count(*)::integer
           from public.usage_events e
          where e.action_key = c.action_key
            and e.created_at >= c.window_start
            and (
              c.subject = 'project'
              or e.user_id = '00000000-0000-0000-0000-00000000aa01'::uuid
            )
       )
  ),
  0,
  'the member and project counters agree with the empty ledger after the refund'
);

-- ---------------------------------------------------------------------------
-- The allowance reads the counters, not usage_events
-- ---------------------------------------------------------------------------

select ok(
  position(
    'usage_events' in pg_get_functiondef('public.chat_agent_allowance(uuid)'::regprocedure)
  ) = 0,
  'chat_agent_allowance never mentions usage_events'
);

select ok(
  (
    public.record_usage(
      'chat.agent.turn',
      '00000000-0000-0000-0000-00000000aa01'::uuid
    ) ->> 'allowed'
  )::boolean,
  'the member takes a fresh turn after the refund'
);

select results_eq(
  $$ select member_used, project_used
       from public.chat_agent_allowance('00000000-0000-0000-0000-00000000aa01'::uuid) $$,
  $$ values (1::integer, 1::integer) $$,
  'chat_agent_allowance reports the counter rows for the member and the project'
);

-- ---------------------------------------------------------------------------
-- Rebuild repairs a drifted counter from the ledger
-- ---------------------------------------------------------------------------

update public.usage_counters
   set count = 7
 where action_key = 'chat.agent.turn'
   and subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01');

select ok(
  public.rebuild_usage_counters() > 0,
  'rebuild_usage_counters rewrites the rows from the ledger'
);

select is(
  (
    select count(*)::integer
      from public.usage_counters c
     where c.action_key = 'chat.agent.turn'
       and c.subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01')
       and c.count <> (
         select count(*)::integer
           from public.usage_events e
          where e.action_key = c.action_key
            and e.created_at >= c.window_start
            and (
              c.subject = 'project'
              or e.user_id = '00000000-0000-0000-0000-00000000aa01'::uuid
            )
       )
  ),
  0,
  'the rebuilt counters agree with the ledger again'
);

-- ---------------------------------------------------------------------------
-- The project cap refuses from the project counter, not a ledger count
-- ---------------------------------------------------------------------------

update public.app_settings set chat_agent_project_daily_turns = 1;

select throws_ok(
  $$ select public.record_usage(
       'chat.agent.turn',
       '00000000-0000-0000-0000-00000000aa02'::uuid
     ) $$,
  '53400',
  'chat agent project daily allowance reached',
  'the project cap trigger refuses the next turn from the project counter row'
);

select is(
  (
    select count(*)::integer
      from public.usage_counters c
     where c.action_key = 'chat.agent.turn'
       and c.subject in ('project', 'u:00000000-0000-0000-0000-00000000aa01')
       and c.count <> (
         select count(*)::integer
           from public.usage_events e
          where e.action_key = c.action_key
            and e.created_at >= c.window_start
            and (
              c.subject = 'project'
              or e.user_id = '00000000-0000-0000-0000-00000000aa01'::uuid
            )
       )
  ),
  0,
  'the refused turn leaves the project counter equal to the ledger'
);

select * from finish();

rollback;
