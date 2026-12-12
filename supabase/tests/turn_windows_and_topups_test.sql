-- The assistant's two windows and its top-up ledger (ADR 0238).
-- Run with `supabase test db` against the local stack - see README.md.

begin;

create extension if not exists pgtap;

select plan(8);

select set_config('test.member', '00000000-0000-0000-0000-00000000ff01', true);

set local session_replication_role = replica;

insert into public.users (id, email, username, is_admin)
values ('00000000-0000-0000-0000-00000000ff01', 'turn-windows@example.invalid', 'turn-windows', false);
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);
set local session_replication_role = origin;

-- The catalogue carries both windows on one row.
select results_eq(
  $$ select free_cap, pro_cap, secondary_window, secondary_free_cap, secondary_pro_cap
       from public.usage_limits
      where key = 'chat.agent.turn' $$,
  $$ values (5, 300, 'monthly'::text, 30, 300) $$,
  'chat.agent.turn is 5 a day and 30 a month on Free, 300 a month on Pro'
);

-- Five turns fill the day.
select is(
  (
    select count(*)::integer
      from generate_series(1, 5) as attempt
     where (
       public.record_usage('chat.agent.turn', '00000000-0000-0000-0000-00000000ff01'::uuid) ->> 'allowed'
     )::boolean
  ),
  5,
  'a Free member''s five turns of the day are allowed'
);

select ok(
  not (
    public.record_usage('chat.agent.turn', '00000000-0000-0000-0000-00000000ff01'::uuid) ->> 'allowed'
  )::boolean,
  'the sixth turn of the day is refused with no top-up to draw'
);

-- Both windows are visible on the account card.
select is(
  (
    select (counter ->> 'cap')::integer
      from jsonb_array_elements(
             public.get_usage_counters('00000000-0000-0000-0000-00000000ff01'::uuid) -> 'counters'
           ) as counter
     where counter ->> 'key' = 'chat.agent.turn.monthly'
  ),
  30,
  'the monthly window is read beside the daily one'
);

select is(
  public.turn_topup_balance('00000000-0000-0000-0000-00000000ff01'::uuid),
  0,
  'a member starts with no purchased turns'
);

-- Two operator grants stack; a provider event id would make a replay collide.
select set_config(
  'test.topup.one',
  public.grant_turn_topup('00000000-0000-0000-0000-00000000ff01'::uuid, 150, 500, 'shamcash')::text,
  true
);
select set_config(
  'test.topup.two',
  public.grant_turn_topup('00000000-0000-0000-0000-00000000ff01'::uuid, 150, 500, 'shamcash')::text,
  true
);

select is(
  public.turn_topup_balance('00000000-0000-0000-0000-00000000ff01'::uuid),
  300,
  'two packs of 150 turns are held as a stackable balance'
);

select ok(
  (
    public.record_usage('chat.agent.turn', '00000000-0000-0000-0000-00000000ff01'::uuid) -> 'counter' ->> 'topup'
  )::boolean,
  'a turn past the daily cap spends a purchased turn and says so'
);

select is(
  public.turn_topup_balance('00000000-0000-0000-0000-00000000ff01'::uuid),
  299,
  'the spent turn was drawn from the balance, not from the daily allowance'
);

select * from finish();

rollback;
