-- The personal news digest's turn record (#2253).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The queue view is the contract: a failed turn leads, then readers who were
-- never served, then the oldest confirmed completion. The table and view are
-- service-role only, and claiming the same reader-date twice increments
-- attempts instead of adding a second row. The whole file rolls back.

begin;

create extension if not exists pgtap;

select plan(11);

-- ---------------------------------------------------------------------------
-- Access: operator bookkeeping only
-- ---------------------------------------------------------------------------

select ok(
  has_table_privilege('service_role', 'public.news_personal_digest_turns', 'select'),
  'service_role reads the turn table'
);

select ok(
  has_table_privilege('service_role', 'public.news_personal_digest_queue', 'select'),
  'service_role reads the queue view'
);

select ok(
  has_function_privilege(
    'service_role',
    'public.claim_news_personal_digest_turn(uuid, date)',
    'execute'
  ),
  'service_role calls the claim function'
);

select ok(
  not has_table_privilege('authenticated', 'public.news_personal_digest_turns', 'select'),
  'a member cannot read the turn table'
);

select ok(
  not has_table_privilege('authenticated', 'public.news_personal_digest_queue', 'select'),
  'a member cannot read the queue view'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.claim_news_personal_digest_turn(uuid, date)',
    'execute'
  ),
  'a member cannot call the claim function'
);

-- ---------------------------------------------------------------------------
-- Fixtures: five opted-in readers and their latest turns
-- ---------------------------------------------------------------------------

insert into auth.users (id, email, email_confirmed_at)
values
  ('00000000-0000-0000-0000-000000002251', 'turn-1@example.invalid', now()),
  ('00000000-0000-0000-0000-000000002252', 'turn-2@example.invalid', now()),
  ('00000000-0000-0000-0000-000000002253', 'turn-3@example.invalid', now()),
  ('00000000-0000-0000-0000-000000002254', 'turn-4@example.invalid', now()),
  ('00000000-0000-0000-0000-000000002255', 'turn-5@example.invalid', now());

insert into public.news_source_preferences (user_id, source_ids, personal_enabled, updated_at)
values
  ('00000000-0000-0000-0000-000000002251', array['source-a'], true, '2026-12-03T00:00:00Z'),
  ('00000000-0000-0000-0000-000000002252', array['source-a'], true, '2026-12-01T00:00:00Z'),
  ('00000000-0000-0000-0000-000000002253', array['source-a'], true, '2026-12-02T00:00:00Z'),
  ('00000000-0000-0000-0000-000000002254', array['source-a'], true, '2026-12-04T00:00:00Z'),
  ('00000000-0000-0000-0000-000000002255', array['source-a'], true, '2026-12-05T00:00:00Z');

insert into public.news_personal_digest_turns (
  user_id, digest_date, state, claimed_at, completed_at, attempts, last_error, updated_at
)
values
  (
    '00000000-0000-0000-0000-000000002251', '2026-12-02', 'failed',
    '2026-12-02T03:00:00Z', null, 1, 'model run timed out after 240s', '2026-12-02T03:01:00Z'
  ),
  (
    '00000000-0000-0000-0000-000000002253', '2026-12-04', 'generated',
    '2026-12-04T03:00:00Z', '2026-12-04T03:02:00Z', 1, null, '2026-12-04T03:02:00Z'
  ),
  (
    '00000000-0000-0000-0000-000000002254', '2026-12-05', 'skipped',
    '2026-12-05T03:00:00Z', '2026-12-05T03:00:10Z', 1, null, '2026-12-05T03:00:10Z'
  ),
  (
    '00000000-0000-0000-0000-000000002255', '2026-12-03', 'generated',
    '2026-12-03T03:00:00Z', '2026-12-03T03:02:00Z', 1, null, '2026-12-03T03:02:00Z'
  );

-- 2251 failed (first), 2252 never served (second), then the oldest completion:
-- 2255 (Dec 3), 2253 (Dec 4), 2254 skipped (Dec 5).
select results_eq(
  $$select user_id::text
      from public.news_personal_digest_queue
     order by queue_rank, completed_at asc nulls first, claimed_at asc nulls first, updated_at asc$$,
  $$values
      ('00000000-0000-0000-0000-000000002251'::text),
      ('00000000-0000-0000-0000-000000002252'::text),
      ('00000000-0000-0000-0000-000000002255'::text),
      ('00000000-0000-0000-0000-000000002253'::text),
      ('00000000-0000-0000-0000-000000002254'::text)$$,
  'queue_rank puts failed first, then never-served, then oldest confirmed completion'
);

-- ---------------------------------------------------------------------------
-- Claiming and completion
-- ---------------------------------------------------------------------------

select public.claim_news_personal_digest_turn(
  '00000000-0000-0000-0000-000000002252',
  date '2026-12-07'
);

select is(
  (
    select attempts::integer
      from public.news_personal_digest_turns
     where user_id = '00000000-0000-0000-0000-000000002252'
       and digest_date = date '2026-12-07'
  ),
  1,
  'a new reader-date turn starts at one attempt'
);

select public.claim_news_personal_digest_turn(
  '00000000-0000-0000-0000-000000002252',
  date '2026-12-07'
);

select is(
  (
    select attempts::integer
      from public.news_personal_digest_turns
     where user_id = '00000000-0000-0000-0000-000000002252'
       and digest_date = date '2026-12-07'
  ),
  2,
  'claiming the same reader-date again increments attempts on one row'
);

select is(
  (
    select count(*)::integer
      from public.news_personal_digest_turns
     where user_id = '00000000-0000-0000-0000-000000002252'
       and digest_date = date '2026-12-07'
  ),
  1,
  'a retried turn is still one row per reader-date'
);

select throws_ok(
  $$update public.news_personal_digest_turns
       set state = 'generated', completed_at = null
     where user_id = '00000000-0000-0000-0000-000000002252'
       and digest_date = date '2026-12-07'$$,
  '23514',
  null,
  'a confirmed outcome cannot exist without completed_at'
);

select * from finish();

rollback;
