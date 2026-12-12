-- Assertions for the app-call ledger (#1226, ADR-0155 as amended).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- `mcp.call` records every outbound call to an app we do not own, a read exactly
-- like a write. The member is no longer capped daily: the executor's five-call
-- turn ceiling is the bound. What is asserted here is the database half, the
-- catalogue row and the fact that an ordinary call is never refused by it.

begin;

create extension if not exists pgtap;

select plan(7);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

select set_config('test.free', '00000000-0000-0000-0000-00000000ee01', true);
select set_config('test.admin', '00000000-0000-0000-0000-00000000ee02', true);
select set_config('test.pro', '00000000-0000-0000-0000-00000000ee03', true);

set local session_replication_role = replica;

insert into public.users (id, email, username, is_admin)
values
  ('00000000-0000-0000-0000-00000000ee01', 'call-free@example.invalid', 'call-free', false),
  ('00000000-0000-0000-0000-00000000ee02', 'call-admin@example.invalid', 'call-admin', true),
  ('00000000-0000-0000-0000-00000000ee03', 'call-pro@example.invalid', 'call-pro', false);
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);
insert into public.user_plans (user_id, plan, expires_at)
values ('00000000-0000-0000-0000-00000000ee03', 'pro', now() + interval '30 days');

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- The catalogue row
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select "window", visitor_cap, free_cap, pro_cap
       from public.usage_limits
      where key = 'mcp.call' $$,
  $$ values ('lifetime'::text, 0, 2147483647, 2147483647) $$,
  'mcp.call is a ledger row with no member cap, and a visitor spends none'
);

select is(
  (
    select (counter ->> 'cap')::integer
      from jsonb_array_elements(
             public.get_usage_counters('00000000-0000-0000-0000-00000000ee01'::uuid) -> 'counters'
           ) as counter
     where counter ->> 'key' = 'mcp.call'
  ),
  2147483647,
  'the ledger row is not a wall: the composer hides its meter now that calls are bounded per turn'
);

-- ---------------------------------------------------------------------------
-- The ledger accepts every call
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer
      from generate_series(1, 6) as attempt
     where (
       public.record_usage('mcp.call', '00000000-0000-0000-0000-00000000ee01'::uuid) ->> 'allowed'
     )::boolean
  ),
  6,
  'there is no daily wall: the sixth call is recorded like the first'
);

select ok(
  (
    public.record_usage('mcp.call', '00000000-0000-0000-0000-00000000ee01'::uuid) ->> 'allowed'
  )::boolean,
  'the executor''s five-call turn ceiling is the only bound on a member''s app calls'
);

select is(
  (
    public.record_usage('mcp.call', '00000000-0000-0000-0000-00000000ee03'::uuid) -> 'counter' ->> 'cap'
  )::integer,
  2147483647,
  'a live Pro activation records against the same uncapped ledger row'
);

select ok(
  not (
    public.record_usage('mcp.call', null, 'test-visitor-call') ->> 'allowed'
  )::boolean,
  'a visitor is refused: an external app has no visitor path (ADR-0113, ADR-0155)'
);

select ok(
  (
    public.record_usage('mcp.call', '00000000-0000-0000-0000-00000000ee02'::uuid) ->> 'allowed'
  )::boolean,
  'record_usage lets an Admin''s app call through, as it does every counted action'
);

select * from finish();

rollback;
