-- Assertions for the plan caps and the post publication rules (#526).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The fixtures deliberately skip the Auth schema: a cap only needs a `user_id`
-- the plan resolver can answer for, and `private.plan_window` treats an unknown
-- uuid as `free`. Rows are therefore seeded with `session_replication_role =
-- replica`, which switches the foreign keys and the very triggers under test
-- off, and then the role goes back to `origin` for the assertions.
--
-- Every write below is either expected to be refused or happens inside the
-- transaction this file rolls back, so nothing is left behind.
--
-- A cap refusal carries SQLSTATE `PL001` (a code of this project's own, so a
-- server-side job can tell it from a real constraint failure), and a client
-- write to a server-owned post column is `42501`.

begin;

create extension if not exists pgtap;

select plan(81);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

-- Three owners: 'capped' sits exactly on the free habits cap, 'admin' sits on
-- it with the admin exemption, 'author' owns the posts.
select set_config('test.capped', '00000000-0000-0000-0000-00000000ca01', true);
select set_config('test.admin', '00000000-0000-0000-0000-00000000ca02', true);
select set_config('test.author', '00000000-0000-0000-0000-00000000ca03', true);
select set_config('test.other', '00000000-0000-0000-0000-00000000ca04', true);

set local session_replication_role = replica;

insert into public.users (id, email, username, is_admin)
values
  ('00000000-0000-0000-0000-00000000ca01', 'cap-capped@example.invalid', 'cap-capped', false),
  ('00000000-0000-0000-0000-00000000ca02', 'cap-admin@example.invalid', 'cap-admin', true),
  ('00000000-0000-0000-0000-00000000ca03', 'cap-author@example.invalid', 'cap-author', false),
  ('00000000-0000-0000-0000-00000000ca04', 'cap-other@example.invalid', 'cap-other', false),
  ('00000000-0000-0000-0000-00000000ca05', 'cap-full@example.invalid', 'cap-full', false),
  ('00000000-0000-0000-0000-00000000ca06', 'cap-room@example.invalid', 'cap-room', false),
  ('00000000-0000-0000-0000-00000000ca07', 'cap-bulk@example.invalid', 'cap-bulk', false);

insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);

-- Five live habits (the free cap) plus one tombstone, for both capped owners.
insert into public.habits (id, user_id, name)
select gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01'::uuid, 'habit-' || n
from generate_series(1, 5) as n;

insert into public.habits (id, user_id, name, deleted_at)
values (
  gen_random_uuid(),
  '00000000-0000-0000-0000-00000000ca01',
  'habit-tombstone',
  now()
);

insert into public.habits (id, user_id, name)
select gen_random_uuid(), '00000000-0000-0000-0000-00000000ca02'::uuid, 'admin-habit-' || n
from generate_series(1, 5) as n;

-- Five published posts (the free cap) and one draft, for the author.
insert into public.posts (id, author_id, slug, content, status, published_at, community_visible)
select
  ('00000000-0000-0000-0000-0000000ca1' || lpad(n::text, 2, '0'))::uuid,
  '00000000-0000-0000-0000-00000000ca03'::uuid,
  'cap-published-' || n,
  'body',
  'published',
  now(),
  true
from generate_series(1, 5) as n;

insert into public.posts (id, author_id, slug, content, status)
values (
  '00000000-0000-0000-0000-000000000a01',
  '00000000-0000-0000-0000-00000000ca03',
  'cap-draft',
  'body',
  'draft'
);

-- A draft owned by somebody else, for the cross-account transition check.
insert into public.posts (id, author_id, slug, content, status)
values (
  '00000000-0000-0000-0000-000000000a02',
  '00000000-0000-0000-0000-00000000ca04',
  'other-draft',
  'body',
  'draft'
);

-- Two more drafts for the same account, for the published-date checks (#552):
-- the account owns one published post, so both fit under the free cap.
insert into public.posts (id, author_id, slug, content, status)
values
  (
    '00000000-0000-0000-0000-000000000a03',
    '00000000-0000-0000-0000-00000000ca04',
    'other-second-draft',
    'body',
    'draft'
  ),
  (
    '00000000-0000-0000-0000-000000000a04',
    '00000000-0000-0000-0000-00000000ca04',
    'other-bulk-draft',
    'body',
    'draft'
  );

-- Three more owners for the unpublish direction of the two buckets (#603):
-- 'full' sits on the drafts cap, 'room' has exactly one slot free, and 'bulk'
-- holds a scheduled post — which already counts in `community_drafts` — so a
-- bulk unpublish has to charge only the row that leaves `published`.
insert into public.posts (id, author_id, slug, content, status, published_at, community_visible)
values (
  '00000000-0000-0000-0000-0000000cb111',
  '00000000-0000-0000-0000-00000000ca05',
  'full-published',
  'body',
  'published',
  now(),
  true
);

insert into public.posts (id, author_id, slug, content, status)
select
  ('00000000-0000-0000-0000-0000000cb1' || lpad(n::text, 2, '0'))::uuid,
  '00000000-0000-0000-0000-00000000ca05'::uuid,
  'full-draft-' || n,
  'body',
  'draft'
from generate_series(1, 5) as n;

insert into public.posts (id, author_id, slug, content, status, published_at, community_visible)
values (
  '00000000-0000-0000-0000-0000000cb211',
  '00000000-0000-0000-0000-00000000ca06',
  'room-published',
  'body',
  'published',
  now(),
  true
);

insert into public.posts (id, author_id, slug, content, status)
select
  ('00000000-0000-0000-0000-0000000cb2' || lpad(n::text, 2, '0'))::uuid,
  '00000000-0000-0000-0000-00000000ca06'::uuid,
  'room-draft-' || n,
  'body',
  'draft'
from generate_series(1, 4) as n;

insert into public.posts (id, author_id, slug, content, status, published_at, community_visible)
values (
  '00000000-0000-0000-0000-0000000cb321',
  '00000000-0000-0000-0000-00000000ca07',
  'bulk-published',
  'body',
  'published',
  now(),
  true
);

insert into public.posts (id, author_id, slug, content, status, publish_at)
values (
  '00000000-0000-0000-0000-0000000cb311',
  '00000000-0000-0000-0000-00000000ca07',
  'bulk-scheduled',
  'body',
  'scheduled',
  now() + interval '1 day'
);

insert into public.posts (id, author_id, slug, content, status)
select
  ('00000000-0000-0000-0000-0000000cb3' || lpad(n::text, 2, '0'))::uuid,
  '00000000-0000-0000-0000-00000000ca07'::uuid,
  'bulk-draft-' || n,
  'body',
  'draft'
from generate_series(1, 3) as n;

-- Two more owners for the memory cap (#1936): 'mem-free' sits exactly on the
-- Free allowance of 50, 'mem-pro' is a live Pro activation with the same 50.
-- Their Auth rows are needed here, unlike the other fixtures: an agent_memories
-- row references auth.users, and the inserts under test are live writes.
insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-00000000ca10', 'cap-mem-free@example.invalid'),
  ('00000000-0000-0000-0000-00000000ca11', 'cap-mem-pro@example.invalid');

insert into public.user_plans (user_id, plan, expires_at)
values ('00000000-0000-0000-0000-00000000ca11', 'pro', now() + interval '30 days');

insert into public.agent_memories (id, user_id, scope, kind, text, created_at)
select
  gen_random_uuid(),
  '00000000-0000-0000-0000-00000000ca10'::uuid,
  'account',
  'fact',
  'free-fact-' || n,
  now() - ((101 - n) || ' minutes')::interval
from generate_series(1, 50) as n;

insert into public.agent_memories (id, user_id, scope, kind, text, created_at)
select
  gen_random_uuid(),
  '00000000-0000-0000-0000-00000000ca11'::uuid,
  'account',
  'fact',
  'pro-fact-' || n,
  now() - ((101 - n) || ' minutes')::interval
from generate_series(1, 50) as n;

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Counting
-- ---------------------------------------------------------------------------

reset role;

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca01', 'habits'),
  5,
  'the count excludes the tombstone'
);

-- ---------------------------------------------------------------------------
-- Habits: the free cap is five
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca01","email":"cap-capped@example.invalid"}',
  true
);

set local role authenticated;

select throws_ok(
  $$insert into public.habits (id, user_id, name)
    values (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', 'sixth')$$,
  'PL001',
  null,
  'a sixth habit is refused at the free cap'
);

select lives_ok(
  $$update public.habits set name = 'renamed'
     where user_id = '00000000-0000-0000-0000-00000000ca01' and name = 'habit-1'$$,
  'editing an owned row that already holds a slot is not a new slot'
);

select throws_ok(
  $$update public.habits set deleted_at = null
     where user_id = '00000000-0000-0000-0000-00000000ca01' and name = 'habit-tombstone'$$,
  'PL001',
  null,
  'reviving a tombstone at the cap is refused'
);

select lives_ok(
  $$update public.habits set deleted_at = now()
     where user_id = '00000000-0000-0000-0000-00000000ca01' and name = 'habit-2'$$,
  'deleting a row still works at the cap'
);

select lives_ok(
  $$update public.habits set deleted_at = null
     where user_id = '00000000-0000-0000-0000-00000000ca01' and name = 'habit-2'$$,
  'the freed slot accepts a revival'
);

-- ---------------------------------------------------------------------------
-- Habits: the exemption is Admin-only
--
-- Asserted on the function rather than through an INSERT: the seeded owners have
-- no Auth row, so a live insert would be refused by the foreign key before the
-- assertion could say anything about the cap.
-- ---------------------------------------------------------------------------

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca02","email":"cap-admin@example.invalid"}',
  true
);

select lives_ok(
  $$select private.assert_owned_item_cap(
      '00000000-0000-0000-0000-00000000ca02'::uuid,
      'habits'
    )$$,
  'an Admin writes past the cap'
);

select throws_ok(
  $$select private.assert_owned_item_cap(
      '00000000-0000-0000-0000-00000000ca01'::uuid,
      'habits'
    )$$,
  'PL001',
  null,
  'a non-admin at the cap is refused'
);

-- ---------------------------------------------------------------------------
-- Posts: the publication columns belong to the server
-- ---------------------------------------------------------------------------

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca03","email":"cap-author@example.invalid"}',
  true
);

select throws_ok(
  $$insert into public.posts (author_id, slug, content, status, published_at, community_visible)
    values ('00000000-0000-0000-0000-00000000ca03', 'cap-sixth', 'body', 'published', now(), true)$$,
  'PL001',
  null,
  'a sixth published post is refused at the free cap'
);

select throws_ok(
  $$update public.posts set status = 'published', published_at = now(), community_visible = true
     where id = '00000000-0000-0000-0000-000000000a01'$$,
  '42501',
  null,
  'a client cannot publish a draft by writing the status columns'
);

select throws_ok(
  $$update public.posts set view_count = 1000
     where id = '00000000-0000-0000-0000-000000000a01'$$,
  '42501',
  null,
  'a client cannot write view_count'
);

select throws_ok(
  $$update public.posts set featured = true
     where id = '00000000-0000-0000-0000-000000000a01'$$,
  '42501',
  null,
  'a client cannot feature a post by writing the column'
);

select lives_ok(
  $$update public.posts set slug = 'cap-draft-edited'
     where id = '00000000-0000-0000-0000-000000000a01'$$,
  'a client keeps writing the editor-owned columns'
);

-- ---------------------------------------------------------------------------
-- Posts: the transitions go through the gated RPCs
--
-- The author sits exactly on the published cap, so these run as the other
-- account, whose only post is a draft.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca04","email":"cap-other@example.invalid"}',
  true
);

select is(
  public.set_post_featured('00000000-0000-0000-0000-000000000a02', true),
  'other-draft',
  'set_post_featured moves the column for the owning author'
);

select is(
  public.publish_post('00000000-0000-0000-0000-000000000a02'),
  'other-draft',
  'publish_post publishes the owning author''s draft'
);

select is(
  public.unpublish_post('00000000-0000-0000-0000-000000000a02'),
  'other-draft',
  'unpublish_post returns the post to draft'
);

select throws_ok(
  $$select public.publish_post('00000000-0000-0000-0000-000000000a01')$$,
  'P0002',
  null,
  'publish_post refuses another account''s post'
);

-- ---------------------------------------------------------------------------
-- Posts: the bulk transition keeps the same rules
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer
     from public.bulk_publish_posts(
       array['00000000-0000-0000-0000-000000000a02'::uuid],
       true
     )),
  1,
  'bulk_publish_posts publishes the owned row'
);

-- Five already published plus this one is exactly the cap, so the batch takes
-- no sixth slot: the check counts only the rows that are not published yet.
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca03","email":"cap-author@example.invalid"}',
  true
);

select is(
  (select count(*)::integer
     from public.bulk_publish_posts(
       array['00000000-0000-0000-0000-0000000ca103'::uuid],
       true
     )),
  0,
  'a batch that publishes an already published row takes no new slot and returns nothing'
);

-- ---------------------------------------------------------------------------
-- Posts: publishing keeps the first publication's date (#552)
--
-- Re-publishing is not a new publication, so it must not refresh
-- `published_at` — the feed orders by that column, and a fresh date would float
-- an old post to the top for free. A draft still gets its date on the way out.
-- ---------------------------------------------------------------------------

-- Pin a known date on the already published row, the way an earlier publish
-- would have. The client roles cannot write this column, so this runs as the
-- migration role.
reset role;

update public.posts
   set published_at = timestamptz '2026-10-01 09:00:00+00'
 where id = '00000000-0000-0000-0000-000000000a02';

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca04","email":"cap-other@example.invalid"}',
  true
);

select is(
  public.publish_post('00000000-0000-0000-0000-000000000a02'),
  'other-draft',
  'publish_post re-saves an already published post'
);

reset role;

select is(
  (select published_at from public.posts where id = '00000000-0000-0000-0000-000000000a02'),
  timestamptz '2026-10-01 09:00:00+00',
  'a re-publish keeps the original published_at'
);

select ok(
  (select published_at is null from public.posts
    where id = '00000000-0000-0000-0000-000000000a03'),
  'a draft carries no published_at'
);

set local role authenticated;

select is(
  public.publish_post('00000000-0000-0000-0000-000000000a03'),
  'other-second-draft',
  'publish_post publishes the second draft'
);

reset role;

select ok(
  (select published_at is not null from public.posts
    where id = '00000000-0000-0000-0000-000000000a03'),
  'publishing a draft stamps published_at'
);

set local role authenticated;

select results_eq(
  $$select public.bulk_publish_posts(
      array[
        '00000000-0000-0000-0000-000000000a02'::uuid,
        '00000000-0000-0000-0000-000000000a04'::uuid
      ],
      true
    )$$,
  $$values ('other-bulk-draft')$$,
  'a mixed bulk publish returns only the rows it transitioned'
);

reset role;

select is(
  (select published_at from public.posts where id = '00000000-0000-0000-0000-000000000a02'),
  timestamptz '2026-10-01 09:00:00+00',
  'a bulk publish leaves an already published date alone'
);

select ok(
  (select published_at is not null from public.posts
    where id = '00000000-0000-0000-0000-000000000a04'),
  'a bulk publish stamps the draft in the same batch'
);

-- ---------------------------------------------------------------------------
-- Posts: unpublishing takes a drafts slot (#603)
--
-- The buckets are separate, and the cap trigger deliberately skips an update of
-- a live row, so the RPC that performs the transition has to ask. Only a
-- `published` row moves: a draft is a no-op and a scheduled row already counts
-- in `community_drafts`, so charging either would count a row against itself.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca05","email":"cap-full@example.invalid"}',
  true
);

set local role authenticated;

select throws_ok(
  $$select public.unpublish_post('00000000-0000-0000-0000-0000000cb111')$$,
  'PL001',
  null,
  'unpublishing into a full drafts bucket is refused'
);

reset role;

select is(
  (select status::text from public.posts where id = '00000000-0000-0000-0000-0000000cb111'),
  'published',
  'a refused unpublish leaves the row published'
);

set local role authenticated;

select is(
  public.unpublish_post('00000000-0000-0000-0000-0000000cb101'),
  'full-draft-1',
  'unpublishing a post that is already a draft still succeeds'
);

reset role;

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca05', 'community_drafts'),
  5,
  'an already-draft row takes no slot'
);

-- The same account shape, one slot lower: the transition fits.
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca06","email":"cap-room@example.invalid"}',
  true
);

set local role authenticated;

select is(
  public.unpublish_post('00000000-0000-0000-0000-0000000cb211'),
  'room-published',
  'unpublishing with one drafts slot free succeeds'
);

reset role;

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca06', 'community_drafts'),
  5,
  'the returned post fills the last drafts slot'
);

-- Two ids, one slot: the selection is longer than the room, but only the
-- published row is a transition into the bucket, so the batch fits.
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca07","email":"cap-bulk@example.invalid"}',
  true
);

set local role authenticated;

select is(
  (select count(*)::integer
     from public.bulk_publish_posts(
       array[
         '00000000-0000-0000-0000-0000000cb321'::uuid,
         '00000000-0000-0000-0000-0000000cb311'::uuid
       ],
       false
     )),
  2,
  'a bulk unpublish moves the published row and the scheduled one'
);

reset role;

select is(
  (select status::text from public.posts where id = '00000000-0000-0000-0000-0000000cb311'),
  'draft',
  'a scheduled row returns to draft without needing a slot'
);

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca07', 'community_drafts'),
  5,
  'a bulk unpublish charges only the row that left published'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca05","email":"cap-full@example.invalid"}',
  true
);

set local role authenticated;

select throws_ok(
  $$select public.bulk_publish_posts(
      array['00000000-0000-0000-0000-0000000cb111'::uuid],
      false
    )$$,
  'PL001',
  null,
  'a bulk unpublish into a full drafts bucket is refused'
);

reset role;

select is(
  (select status::text from public.posts where id = '00000000-0000-0000-0000-0000000cb111'),
  'published',
  'a refused bulk unpublish writes nothing'
);

-- ---------------------------------------------------------------------------
-- The visitor rules and the news-source ceiling (ADR-0093)
-- ---------------------------------------------------------------------------

select throws_ok(
  $$insert into public.news_source_preferences (user_id, source_ids)
    values (
      '00000000-0000-0000-0000-00000000ca05',
      array['a','b','c','d','e','f']
    )$$,
  'PL001',
  null,
  'a free reader cannot select more than five news sources'
);

-- The row a reader already has is not a save. Six sources were selectable while
-- the ceiling was 64, so a free reader can hold six; the columns beside the
-- selection — the digest flag, the nightly run's served marker — are writable,
-- and only another source is refused (ADR-0075, 2026-11-05 amendment).
set local session_replication_role = replica;

insert into public.news_source_preferences (user_id, source_ids, personal_enabled)
values (
  '00000000-0000-0000-0000-00000000ca05',
  array['a','b','c','d','e','f'],
  false
);

set local session_replication_role = origin;

select lives_ok(
  $$update public.news_source_preferences
       set personal_enabled = true
     where user_id = '00000000-0000-0000-0000-00000000ca05'$$,
  'a selection already over the cap does not refuse the digest flag beside it'
);

select throws_ok(
  $$update public.news_source_preferences
       set source_ids = array['a','b','c','d','e','f','g']
     where user_id = '00000000-0000-0000-0000-00000000ca05'$$,
  'PL001',
  null,
  'the same row still cannot carry a seventh source'
);

insert into public.short_links (
  code, original_url, is_blocked, created_at, updated_at, visitor_key
) values (
  'cap-anon-1', 'https://example.com/one', false, now(), now(), 'visitor-cap'
);

select throws_ok(
  $$insert into public.short_links (
      code, original_url, is_blocked, created_at, updated_at, visitor_key
    ) values (
      'cap-anon-2', 'https://example.com/two', false, now(), now(), 'visitor-cap'
    )$$,
  'PL001',
  null,
  'a visitor cannot create a second live anonymous link'
);

-- ---------------------------------------------------------------------------
-- A visitor with no cookie is counted by the salted address (#701)
-- ---------------------------------------------------------------------------

-- The first counted request of a new browser arrives before the middleware's
-- response cookie is stored, so the route passes the salted address and no
-- cookie. It used to be refused as an invalid subject (`22023`), which the
-- route answered as a 500 instead of counting the request.

select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'ip-only-hash'
  ) ->> 'allowed')::boolean,
  true,
  'an IP-only visitor records one counted event'
);

select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'ip-only-hash'
  ) ->> 'allowed')::boolean,
  false,
  'a second IP-only request is refused by the visitor cap'
);

select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'ip-only-hash'
  ) -> 'counter' ->> 'remaining')::integer,
  0,
  'the refusal reports the visitor counter as spent rather than raising'
);

select is(
  (
    select count(*)::integer
      from public.usage_events e
     where e.ip_hash = 'ip-only-hash'
       and e.user_id is null
       and e.visitor_key is null
  ),
  1,
  'the IP-only event keeps the salted hash and no cookie'
);

select throws_ok(
  $$select public.record_usage('quran.surah.read', null, null, null)$$,
  '22023',
  null,
  'a subject with neither a user, a cookie nor an address is refused'
);

select throws_ok(
  $$select public.record_usage('quran.surah.read', null, '  ', '  ')$$,
  '22023',
  null,
  'a blank cookie and a blank address are no subject at all'
);

select is(
  (public.record_usage(
    'quran.surah.read', null, 'cookie-only-visitor', null
  ) ->> 'allowed')::boolean,
  true,
  'a cookie-only visitor still counts'
);

select is(
  (public.record_usage(
    'quran.surah.read', '00000000-0000-0000-0000-00000000ca06', null, null
  ) ->> 'allowed')::boolean,
  true,
  'a signed-in caller still counts against their own allowance'
);

-- The dedupe lookup is the half the row records, so a cookie-less replay is
-- the same surah read twice rather than a second counted read.
select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'ip-only-dedupe-hash', null, 'surah-day-1'
  ) ->> 'duplicate')::boolean,
  false,
  'an IP-only subject records the first read of a surah day'
);

select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'ip-only-dedupe-hash', null, 'surah-day-1'
  ) ->> 'duplicate')::boolean,
  true,
  'an IP-only subject dedupes its own replay'
);

select is(
  (
    select count(*)::integer
      from public.usage_events e
     where e.ip_hash = 'ip-only-dedupe-hash'
  ),
  1,
  'the deduped replay writes no second event'
);

-- ---------------------------------------------------------------------------
-- A member's event is not a visitor's (#779)
-- ---------------------------------------------------------------------------

-- `record_usage` records the salted address on a member's event too, and the
-- visitor rule matched on the address alone, so a read made while signed in
-- spent the signed-out allowance of the same connection: sign in, read,
-- sign out, and the visitor was already out. ADR-0093 counts a member by
-- `user_id` alone.

select is(
  (public.record_usage(
    'quran.surah.read', '00000000-0000-0000-0000-00000000ca07', null,
    'member-address-hash'
  ) ->> 'allowed')::boolean,
  true,
  'a member records a counted action from an address a visitor also uses'
);

select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'member-address-hash'
  ) ->> 'allowed')::boolean,
  true,
  'the member event leaves the address-only visitor allowance untouched'
);

select is(
  (
    select count(*)::integer
      from public.usage_events e
     where e.ip_hash = 'member-address-hash'
  ),
  2,
  'the member row keeps its address, and the visitor row is a second event'
);

-- The same defect on the other half of the dedupe rule: a member's `dedupe_key`
-- made a visitor's identical action read as a replay and cost nothing, and the
-- address-keyed unique index refused the visitor's own row outright.
select is(
  (public.record_usage(
    'quran.surah.read', '00000000-0000-0000-0000-00000000ca07', null,
    'member-dedupe-hash', null, 'surah-shared-day'
  ) ->> 'allowed')::boolean,
  true,
  'a member records a surah read from an address'
);

select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'member-dedupe-hash', null,
    'surah-shared-day'
  ) ->> 'duplicate')::boolean,
  false,
  'a member dedupe key does not make a visitor''s surah day a replay'
);

-- And the replay guard a local scan uses: the event id belongs to the member.
select is(
  (public.record_usage(
    'scanner.scan', '00000000-0000-0000-0000-00000000ca07', null,
    'member-event-hash', '00000000-0000-0000-0000-00000000cb01'
  ) ->> 'allowed')::boolean,
  true,
  'a member records a locally counted scan from an address'
);

select is(
  (public.record_usage(
    'scanner.scan', null, null, 'member-event-hash',
    '00000000-0000-0000-0000-00000000cb01'
  ) ->> 'duplicate')::boolean,
  false,
  'a member event id does not make a visitor scan a replay'
);

select is(
  (public.record_usage(
    'quran.surah.read', null, null, 'member-address-hash'
  ) ->> 'allowed')::boolean,
  false,
  'the address-only visitor is refused by its own event, not the member row'
);

-- ---------------------------------------------------------------------------
-- Connectors: the connected-app cap is one pool, and the write is refused (#1266)
-- ---------------------------------------------------------------------------

-- `mcp_connected_apps` counts the inbound OAuth clients and the live outbound
-- connections in one pool (ADR-0155). The outbound half had no trigger, so a
-- write that skipped the service — a second consent callback, a direct insert —
-- could sit over the cap. Free is one.

set local session_replication_role = replica;

insert into public.mcp_catalog_servers (registry_name, remote_url)
values
  ('io.example/cap-one', 'https://one.example/mcp'),
  ('io.example/cap-two', 'https://two.example/mcp');

insert into public.mcp_connections (user_id, registry_name, server_url)
values (
  '00000000-0000-0000-0000-00000000ca09',
  'io.example/cap-one',
  'https://one.example/mcp'
);

-- An account that was already over the cap when the trigger arrived: the
-- trigger never deletes, so both rows stay and only a new write is refused.
insert into public.mcp_connections (user_id, registry_name, server_url)
values
  ('00000000-0000-0000-0000-00000000ca0a', 'io.example/cap-one', 'https://one.example/mcp'),
  ('00000000-0000-0000-0000-00000000ca0a', 'io.example/cap-two', 'https://two.example/mcp');

set local session_replication_role = origin;

select throws_ok(
  $$insert into public.mcp_connections (user_id, registry_name, server_url)
    values (
      '00000000-0000-0000-0000-00000000ca09',
      'io.example/cap-two',
      'https://two.example/mcp'
    )$$,
  'PL001',
  null,
  'a second live connection is refused at the free cap'
);

select lives_ok(
  $$insert into public.mcp_connections (user_id, registry_name, server_url, status)
    values (
      '00000000-0000-0000-0000-00000000ca09',
      'io.example/cap-two',
      'https://two.example/mcp',
      'revoked'
    )$$,
  'a revoked row takes no slot, so writing one is not refused'
);

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca09', 'mcp_connected_apps'),
  1,
  'the count is the live connection, not the revoked one'
);

select lives_ok(
  $$delete from public.mcp_connections
     where user_id = '00000000-0000-0000-0000-00000000ca09'
       and status = 'active'$$,
  'disconnecting at the cap still works'
);

select lives_ok(
  $$insert into public.mcp_connections (user_id, registry_name, server_url)
    values (
      '00000000-0000-0000-0000-00000000ca09',
      'io.example/cap-two',
      'https://two.example/mcp'
    )$$,
  'the freed slot accepts the next connection'
);

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca09', 'mcp_connected_apps'),
  1,
  'the freed slot is the new row, not a second one beside it'
);

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca0a', 'mcp_connected_apps'),
  2,
  'an account already over the cap keeps its rows'
);

select lives_ok(
  $$update public.mcp_connections set display_name = 'renamed'
     where user_id = '00000000-0000-0000-0000-00000000ca0a'$$,
  'editing a row that already holds a slot is not a new slot, over cap or not'
);

-- ---------------------------------------------------------------------------
-- Memories: the same trigger, with the recent exchange rolling off (#1936)
-- ---------------------------------------------------------------------------

reset role;

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca10', 'memories'),
  50,
  'the memory count is the live facts, one per capped fact'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca10","email":"cap-mem-free@example.invalid"}',
  true
);

set local role authenticated;

select throws_ok(
  $$insert into public.agent_memories (id, user_id, scope, kind, text)
    values (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca10', 'account', 'fact', 'free-fact-51')$$,
  'PL001',
  null,
  'the 51st fact is refused by the same cap trigger that guards habits'
);

-- The generated key and its lookup agree on the normal form, so a repeated
-- fact is one indexed read instead of a list of the member's whole store.
reset role;

select is(
  private.agent_memory_fact_key(
    '00000000-0000-0000-0000-00000000ca10'::uuid,
    'account', null, null, 'fact', '  FREE-FACT-1  '
  ),
  (select fact_key from public.agent_memories
    where user_id = '00000000-0000-0000-0000-00000000ca10' and text = 'free-fact-1'),
  'the generated fact_key is the same normal form the duplicate lookup hashes'
);

-- The lookup and its key helper are not SECURITY DEFINER, and no role holds
-- USAGE on `private` in the project, so the normal-form assertions run as the
-- owner. What they test is the key's shape, not a caller's grant.
reset role;

select is(
  public.agent_memory_find_duplicate(
    '00000000-0000-0000-0000-00000000ca10'::uuid,
    'account', null, null, 'fact', '  FREE-FACT-1  '
  ) ->> 'text',
  'free-fact-1',
  'the duplicate lookup answers the existing row by its fact key'
);

select ok(
  public.agent_memory_find_duplicate(
    '00000000-0000-0000-0000-00000000ca10'::uuid,
    'product', 'x', null, 'fact', 'free-fact-1'
  ) is null,
  'a different scope is a different fact, so the lookup finds nothing'
);

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca11","email":"cap-mem-pro@example.invalid"}',
  true
);

set local role authenticated;

select lives_ok(
  $$insert into public.agent_memories (id, user_id, scope, kind, text)
    values (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca11', 'account', 'fact', 'pro-fact-51')$$,
  'the same row is accepted on Pro, whose cap is 500'
);

reset role;

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca11', 'memories'),
  51,
  'the Pro fact took a live slot'
);

set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ca10","email":"cap-mem-free@example.invalid"}',
  true
);

select is(
  public.agent_memory_make_room('00000000-0000-0000-0000-00000000ca10'::uuid, 1),
  1,
  'the write path rolls exactly one fact off at the Free ceiling'
);

reset role;

select is(
  private.owned_item_count('00000000-0000-0000-0000-00000000ca10', 'memories'),
  49,
  'the rolled fact no longer holds a slot'
);

select ok(
  (select deleted_at is not null from public.agent_memories
    where user_id = '00000000-0000-0000-0000-00000000ca10' and text = 'free-fact-1'),
  'it is the oldest fact that rolled off, as a tombstone rather than a delete'
);

set local role authenticated;

select lives_ok(
  $$insert into public.agent_memories (id, user_id, scope, kind, text)
    values (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca10', 'account', 'fact', 'free-fact-52')$$,
  'the freed slot accepts the new fact on the retry'
);

reset role;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

reset role;

select ok(
  not has_function_privilege('anon', 'public.publish_post(uuid,jsonb)', 'execute'),
  'anon cannot publish'
);

select * from finish();

rollback;
