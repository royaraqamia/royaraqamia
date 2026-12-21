-- A tombstone is not in the public projection of `public.posts` (#1544)
--
-- A delete writes only `deleted_at` (backend/repositories/blogpress/posts.ts),
-- so a published post keeps `status = 'published'` and `community_visible =
-- true` when its author deletes it. The repository filters the tombstone; the
-- SELECT policy is what `anon` reaches through PostgREST with the publishable
-- key, so the public branch has to exclude it too.
--
-- `20261208130000_hide_deleted_posts_from_public_read.sql` narrowed the public
-- branch, and `20270336000000_one_public_post_predicate.sql` moved that branch
-- onto `private.post_is_public`, which owns `deleted_at is null` along with the
-- other public-post conditions. The author branch stays unconditional, which
-- is what keeps `deletePost`'s `update ... returning slug` answering a row.
-- This file pins both halves, and the catalog itself, so a later policy rewrite
-- that drops the tombstone condition fails here rather than in production.
--
-- Run with `supabase test db` against the local stack - see README.md. The whole
-- file rolls back, and the fixtures are seeded with `session_replication_role =
-- replica` so the post triggers stay out of the way.

begin;

create extension if not exists pgtap;

select plan(10);

-- ---------------------------------------------------------------------------
-- The policy: the public branch names the tombstone, and there is only one
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer
      from pg_policies
     where schemaname = 'public'
       and tablename = 'posts'
       and cmd = 'SELECT'
       and permissive = 'PERMISSIVE'
  ),
  1,
  'posts carries one permissive SELECT policy'
);

select is(
  (
    select strpos(lower(qual), 'post_is_public') > 0
      from pg_policies
     where schemaname = 'public'
       and tablename = 'posts'
       and cmd = 'SELECT'
       and policyname = 'posts_select_own_or_published'
  ),
  true,
  'the public branch of the posts SELECT policy calls private.post_is_public'
);

select is(
  strpos(
    lower(pg_get_functiondef(
      'private.post_is_public(public.post_status,boolean,timestamptz,timestamptz)'::regprocedure
    )),
    'p_deleted_at is null'
  ) > 0,
  true,
  'private.post_is_public excludes tombstoned rows'
);

-- ---------------------------------------------------------------------------
-- Fixtures: a live published post, a published tombstone, a draft tombstone
-- ---------------------------------------------------------------------------

set local session_replication_role = replica;

insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-000000001401', 'tombstone-author@example.invalid', 'tombstone-author'),
  ('00000000-0000-0000-0000-000000001402', 'tombstone-stranger@example.invalid', 'tombstone-stranger');
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);
insert into public.posts (id, author_id, slug, content, status, published_at, community_visible, deleted_at)
values
  (
    '00000000-0000-0000-0000-000000001411',
    '00000000-0000-0000-0000-000000001401',
    'tombstone-live-published',
    'live',
    'published',
    now(),
    true,
    null
  ),
  (
    '00000000-0000-0000-0000-000000001412',
    '00000000-0000-0000-0000-000000001401',
    'tombstone-deleted-published',
    'deleted',
    'published',
    now(),
    true,
    now()
  ),
  (
    '00000000-0000-0000-0000-000000001413',
    '00000000-0000-0000-0000-000000001401',
    'tombstone-deleted-draft',
    'deleted draft',
    'draft',
    null,
    false,
    now()
  );

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- anon: the published row only - the tombstone query from the issue answers []
-- ---------------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select is(
  (
    select count(*)::integer
      from public.posts
     where id = '00000000-0000-0000-0000-000000001411'
  ),
  1,
  'anon reads the live published post'
);

select is(
  (select count(*)::integer from public.posts where deleted_at is not null),
  0,
  'anon reads no tombstoned post, published or not'
);

-- ---------------------------------------------------------------------------
-- A signed-in non-author: the same public projection
-- ---------------------------------------------------------------------------

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000001402')::text,
  true
);
set local role authenticated;

select is(
  (
    select count(*)::integer
      from public.posts
     where id = '00000000-0000-0000-0000-000000001412'
  ),
  0,
  'a signed-in non-author reads no deleted published post'
);

select is(
  (
    select count(*)::integer
      from public.posts
     where id = '00000000-0000-0000-0000-000000001411'
  ),
  1,
  'a signed-in non-author still reads the live published post'
);

-- ---------------------------------------------------------------------------
-- The author: their own tombstone, in any state - what deletePost's
-- `update ... returning slug` relies on
-- ---------------------------------------------------------------------------

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000001401')::text,
  true
);
set local role authenticated;

select is(
  (
    select count(*)::integer
      from public.posts
     where id = '00000000-0000-0000-0000-000000001412'
  ),
  1,
  'the author still reads their own deleted published post'
);

select is(
  (
    select count(*)::integer
      from public.posts
     where id = '00000000-0000-0000-0000-000000001413'
  ),
  1,
  'the author still reads their own deleted draft'
);

select is(
  (select count(*)::integer from public.posts),
  3,
  'the author reads every post they own, tombstone or not'
);

reset role;

select * from finish();

rollback;
