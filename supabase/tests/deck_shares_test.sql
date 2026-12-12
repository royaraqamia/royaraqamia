-- The deck-share preview and copy (ADR-0259, phase 6)
--
-- `deck_shares` is owner-only with no grant to `anon`; the public read is
-- `deck_share_preview`, a security-definer function that takes the token and
-- returns a fixed projection without the owner. This file proves that
-- projection, the rotation of a deck's single link, the wipe on revoke, and the
-- receiver-priced copy.
--
-- Run with `supabase test db` against the local stack - see README.md. The
-- whole file rolls back; fixtures use `session_replication_role = replica` so
-- the foreign keys and the cap trigger stay out of the seed.

begin;

create extension if not exists pgtap;

select plan(19);

-- ---------------------------------------------------------------------------
-- Fixtures: an owner's deck, a receiver, and a receiver already at the card cap
-- ---------------------------------------------------------------------------

select set_config('test.owner', '00000000-0000-0000-0000-00000000f101', true);
select set_config('test.receiver', '00000000-0000-0000-0000-00000000f102', true);
select set_config('test.capped', '00000000-0000-0000-0000-00000000f103', true);

set local session_replication_role = replica;

-- The three members the fixtures act as. The seed skips the signup triggers, but
-- the tables below carry a real FK to auth.users (and the app one to
-- public.users), so both rows have to exist.
insert into auth.users (id, email, email_confirmed_at)
values
  ('00000000-0000-0000-0000-00000000f101', 'deck-owner@example.invalid', now()),
  ('00000000-0000-0000-0000-00000000f102', 'deck-receiver@example.invalid', now()),
  ('00000000-0000-0000-0000-00000000f103', 'deck-capped@example.invalid', now());

insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-00000000f101', 'deck-owner@example.invalid', 'deck-owner'),
  ('00000000-0000-0000-0000-00000000f102', 'deck-receiver@example.invalid', 'deck-receiver'),
  ('00000000-0000-0000-0000-00000000f103', 'deck-capped@example.invalid', 'deck-capped');

insert into public.flashcard_decks (id, user_id, title, description)
values (
  '00000000-0000-0000-0000-00000000f201',
  '00000000-0000-0000-0000-00000000f101',
  'مشاركة',
  'وصف المجموعة'
);

insert into public.flashcards (id, user_id, deck_id, kind, front, back, deleted_at)
values
  (
    '00000000-0000-0000-0000-00000000f301',
    '00000000-0000-0000-0000-00000000f101',
    '00000000-0000-0000-0000-00000000f201',
    'basic',
    'سؤال أوّل',
    'جواب',
    null
  ),
  (
    '00000000-0000-0000-0000-00000000f302',
    '00000000-0000-0000-0000-00000000f101',
    '00000000-0000-0000-0000-00000000f201',
    'cloze',
    '{{c1::دمشق}} عاصمة',
    '',
    null
  ),
  (
    '00000000-0000-0000-0000-00000000f303',
    '00000000-0000-0000-0000-00000000f101',
    '00000000-0000-0000-0000-00000000f201',
    'basic',
    'محذوفة',
    '',
    now()
  );

-- A receiver with no decks, and one sitting exactly on the free card ceiling.
insert into public.flashcard_decks (id, user_id, title)
values ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-00000000f103', 'ممتلئة');

insert into public.flashcards (id, user_id, deck_id, kind, front, back)
select
  gen_random_uuid(),
  '00000000-0000-0000-0000-00000000f103',
  '00000000-0000-0000-0000-00000000f202',
  'basic',
  'بطاقة ' || n,
  'جواب'
from generate_series(1, 100) as n;

reset role;
set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- The grants: the table is private, the preview is public, the copy is not
-- ---------------------------------------------------------------------------

select ok(
  not has_table_privilege('anon', 'public.deck_shares', 'SELECT'),
  'anon cannot select the share table'
);

select ok(
  not has_function_privilege('anon', 'public.copy_deck_share(uuid,text)', 'EXECUTE'),
  'anon cannot copy a share into an account'
);

select ok(
  has_function_privilege('anon', 'public.deck_share_preview(text)', 'EXECUTE'),
  'anon can read the preview projection'
);

-- ---------------------------------------------------------------------------
-- Creating one, as its owner
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000f101')::text,
  true
);
set local role authenticated;

select is(
  (
    public.save_deck_share(
      '00000000-0000-0000-0000-00000000f101',
      '00000000-0000-0000-0000-00000000f201',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    ) ->> 'token'
  ),
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'the owner mints a link with the token it supplied'
);

-- A malformed token is refused before the row is written.
select throws_ok(
  $$
    select public.save_deck_share(
      '00000000-0000-0000-0000-00000000f101',
      '00000000-0000-0000-0000-00000000f201',
      'short'
    )
  $$,
  '22023',
  'bad token',
  'a malformed token is refused'
);

-- Another member's deck is not shareable: as that member, the deck is not theirs.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000f102')::text,
  true
);

select is(
  public.save_deck_share(
    '00000000-0000-0000-0000-00000000f102',
    '00000000-0000-0000-0000-00000000f201',
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  ),
  null,
  'another member cannot snapshot a deck that is not theirs'
);

-- ---------------------------------------------------------------------------
-- The public preview
-- ---------------------------------------------------------------------------

reset role;
set local role anon;

select is(
  public.deck_share_preview('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') ->> 'title',
  'مشاركة',
  'the preview answers the snapshot title'
);

select is(
  (
    public.deck_share_preview('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') ->> 'cardCount'
  )::integer,
  2,
  'the preview counts the live cards only'
);

select ok(
  not (public.deck_share_preview('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') ? 'userId'),
  'the projection never carries the owner'
);

select is(
  public.deck_share_preview('cccccccccccccccccccccccccccccccc'),
  null,
  'an unknown token answers nothing'
);

-- ---------------------------------------------------------------------------
-- One row per deck: a second share rotates the token
-- ---------------------------------------------------------------------------

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000f101')::text,
  true
);
set local role authenticated;

select public.save_deck_share(
  '00000000-0000-0000-0000-00000000f101',
  '00000000-0000-0000-0000-00000000f201',
  'dddddddddddddddddddddddddddddddd'
);

select is(
  (
    select count(*)::integer
      from public.deck_shares
     where deck_id = '00000000-0000-0000-0000-00000000f201'
  ),
  1,
  'sharing again keeps one row for the deck'
);

reset role;
set local role anon;

select is(
  public.deck_share_preview('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  null,
  'the rotated token stops answering'
);

select is(
  public.deck_share_preview('dddddddddddddddddddddddddddddddd') ->> 'title',
  'مشاركة',
  'the new token answers'
);

-- ---------------------------------------------------------------------------
-- Adding it spends the receiver's ceilings
-- ---------------------------------------------------------------------------

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000f102')::text,
  true
);
set local role authenticated;

select set_config(
  'test.copied',
  public.copy_deck_share(
    '00000000-0000-0000-0000-00000000f102',
    'dddddddddddddddddddddddddddddddd'
  ) ->> 'deckId',
  true
);

select ok(
  current_setting('test.copied') is not null,
  'a live token copies into the receiver''s account'
);

select is(
  (
    select count(*)::integer
      from public.flashcards
     where user_id = '00000000-0000-0000-0000-00000000f102'
       and deck_id = current_setting('test.copied')::uuid
       and deleted_at is null
  ),
  2,
  'the copy brings the snapshot''s live cards'
);

select is(
  public.copy_deck_share(
    '00000000-0000-0000-0000-00000000f102',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  ),
  null,
  'a rotated token copies nothing'
);

-- A receiver already at the ceiling is refused, not given a prefix.
reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000f103')::text,
  true
);
set local role authenticated;

select throws_ok(
  $$
    select public.copy_deck_share(
      '00000000-0000-0000-0000-00000000f103',
      'dddddddddddddddddddddddddddddddd'
    )
  $$,
  'PL001',
  null,
  'a copy over the card ceiling is refused'
);

-- ---------------------------------------------------------------------------
-- Revoking wipes the snapshot
-- ---------------------------------------------------------------------------

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000f101')::text,
  true
);
set local role authenticated;

update public.deck_shares
   set revoked_at = now(),
       cards = '[]'::jsonb,
       title = '',
       description = '',
       card_count = 0
 where token = 'dddddddddddddddddddddddddddddddd';

select is(
  (
    select count(*)::integer
      from public.deck_shares
     where token = 'dddddddddddddddddddddddddddddddd'
       and revoked_at is not null
       and jsonb_array_length(cards) = 0
  ),
  1,
  'the owner revokes their own link and its snapshot is wiped'
);

reset role;
set local role anon;

select is(
  public.deck_share_preview('dddddddddddddddddddddddddddddddd'),
  null,
  'a revoked token answers nothing'
);

select * from finish();

rollback;
