-- Every public-post door answers the same question for every post state (#2710)
--
-- The rule lives once in `private.post_is_public`:
--   published, community-visible, not tombstoned, and published_at in the past.
-- This matrix seeds one row of each edge state and asks every SQL door the
-- same question: which rows are public? A door that restates the predicate and
-- drifts fails here instead of surfacing as a feed card whose counters read 0.
--
-- Run with `supabase test db` against the local stack - see README.md. The
-- whole file rolls back; fixtures seed with `session_replication_role = replica`
-- so the published_at guard and plan-cap triggers stay out of the way while the
-- eight states, including a published row with a null date, are created.

begin;

create extension if not exists pgtap;

select plan(16);

set local session_replication_role = replica;

insert into public.users (id, email, username, verified, is_hidden)
values
  (
    '00000000-0000-0000-0000-000000027101',
    'visibility-author@example.invalid',
    'visibility-author',
    true,
    false
  ),
  (
    '00000000-0000-0000-0000-000000027102',
    'visibility-liker@example.invalid',
    'visibility-liker',
    true,
    false
  );
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);

-- Eight states, one per row. Only `vis-published-dated` is public.
insert into public.posts
  (id, author_id, slug, content, status, published_at, publish_at,
   community_visible, deleted_at)
values
  -- published with a past date
  (
    '00000000-0000-0000-0000-000000027201',
    '00000000-0000-0000-0000-000000027101',
    'vis-published-dated',
    'live',
    'published',
    now() - interval '1 hour',
    null,
    true,
    null
  ),
  -- draft
  (
    '00000000-0000-0000-0000-000000027202',
    '00000000-0000-0000-0000-000000027101',
    'vis-draft',
    'draft',
    'draft',
    null,
    null,
    true,
    null
  ),
  -- hidden: published but not community-visible
  (
    '00000000-0000-0000-0000-000000027203',
    '00000000-0000-0000-0000-000000027101',
    'vis-hidden',
    'hidden',
    'published',
    now() - interval '1 hour',
    null,
    false,
    null
  ),
  -- tombstoned: published, visible, deleted
  (
    '00000000-0000-0000-0000-000000027204',
    '00000000-0000-0000-0000-000000027101',
    'vis-tombstoned',
    'deleted',
    'published',
    now() - interval '1 hour',
    null,
    true,
    now() - interval '1 hour'
  ),
  -- published with a null date
  (
    '00000000-0000-0000-0000-000000027205',
    '00000000-0000-0000-0000-000000027101',
    'vis-published-null-date',
    'undated',
    'published',
    null,
    null,
    true,
    null
  ),
  -- published with a future date
  (
    '00000000-0000-0000-0000-000000027206',
    '00000000-0000-0000-0000-000000027101',
    'vis-published-future',
    'future',
    'published',
    now() + interval '1 day',
    null,
    true,
    null
  ),
  -- scheduled and due: not public until the promotion cron runs
  (
    '00000000-0000-0000-0000-000000027207',
    '00000000-0000-0000-0000-000000027101',
    'vis-scheduled-due',
    'scheduled due',
    'scheduled',
    null,
    now() - interval '1 hour',
    true,
    null
  ),
  -- scheduled in the future
  (
    '00000000-0000-0000-0000-000000027208',
    '00000000-0000-0000-0000-000000027101',
    'vis-scheduled-future',
    'scheduled future',
    'scheduled',
    null,
    now() + interval '1 day',
    true,
    null
  );

-- One live comment per post, so the comment doors have something to admit or hide.
insert into public.post_comments (id, post_id, author_id, body)
select
  ('00000000-0000-0000-0000-0000000273' || lpad(n::text, 2, '0'))::uuid,
  ('00000000-0000-0000-0000-0000000272' || lpad(n::text, 2, '0'))::uuid,
  '00000000-0000-0000-0000-000000027102',
  'fixture comment ' || n
from generate_series(1, 8) as n;

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- The predicate has one implementation, and every door calls it
-- ---------------------------------------------------------------------------

select ok(
  (select position('post_is_public' in qual) > 0
     from pg_policies
    where schemaname = 'public'
      and tablename = 'posts'
      and policyname = 'posts_select_own_or_published'),
  'the posts SELECT policy calls private.post_is_public'
);

select ok(
  (select position('post_is_public' in qual) > 0
     from pg_policies
    where schemaname = 'public'
      and tablename = 'post_comments'
      and policyname = 'Published post comments are public'),
  'the post_comments SELECT policy calls private.post_is_public'
);

select ok(
  position('post_is_public' in pg_get_functiondef('public.post_like(uuid,uuid,boolean)'::regprocedure)) > 0,
  'post_like calls private.post_is_public'
);

select ok(
  position('post_is_public' in pg_get_functiondef('public.post_comment_create(uuid,uuid,text)'::regprocedure)) > 0,
  'post_comment_create calls private.post_is_public'
);

select ok(
  position('post_is_public' in pg_get_functiondef('public.post_engagement_counts(uuid[])'::regprocedure)) > 0,
  'post_engagement_counts calls private.post_is_public'
);

select ok(
  position('post_is_public' in pg_get_functiondef('public.post_comments_page(uuid,uuid,timestamp with time zone,uuid,integer)'::regprocedure)) > 0,
  'post_comments_page calls private.post_is_public'
);

select ok(
  position('post_is_public' in pg_get_functiondef('private.comment_can_see_post(uuid)'::regprocedure)) > 0,
  'comment_can_see_post calls private.post_is_public'
);

-- ---------------------------------------------------------------------------
-- Door 1: posts SELECT policy, as anon
-- ---------------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select results_eq(
  $$
    select id
      from public.posts
     where id = any(array[
       '00000000-0000-0000-0000-000000027201'::uuid,
       '00000000-0000-0000-0000-000000027202'::uuid,
       '00000000-0000-0000-0000-000000027203'::uuid,
       '00000000-0000-0000-0000-000000027204'::uuid,
       '00000000-0000-0000-0000-000000027205'::uuid,
       '00000000-0000-0000-0000-000000027206'::uuid,
       '00000000-0000-0000-0000-000000027207'::uuid,
       '00000000-0000-0000-0000-000000027208'::uuid
     ])
  $$,
  $$ values ('00000000-0000-0000-0000-000000027201'::uuid) $$,
  'posts RLS admits only the published-dated row'
);

-- ---------------------------------------------------------------------------
-- Door 2: post_comments SELECT policy, as anon
-- ---------------------------------------------------------------------------

select results_eq(
  $$
    select post_id
      from public.post_comments
     where post_id = any(array[
       '00000000-0000-0000-0000-000000027201'::uuid,
       '00000000-0000-0000-0000-000000027202'::uuid,
       '00000000-0000-0000-0000-000000027203'::uuid,
       '00000000-0000-0000-0000-000000027204'::uuid,
       '00000000-0000-0000-0000-000000027205'::uuid,
       '00000000-0000-0000-0000-000000027206'::uuid,
       '00000000-0000-0000-0000-000000027207'::uuid,
       '00000000-0000-0000-0000-000000027208'::uuid
     ])
     and id between '00000000-0000-0000-0000-000000027301'::uuid
                 and '00000000-0000-0000-0000-000000027308'::uuid
  $$,
  $$ values ('00000000-0000-0000-0000-000000027201'::uuid) $$,
  'post_comments RLS admits only the comment on the published-dated post'
);

-- ---------------------------------------------------------------------------
-- Door 3: post_like, as the service role
-- ---------------------------------------------------------------------------

reset role;
set local role service_role;

select results_eq(
  $$
    select p.id, l.liked
      from unnest(array[
        '00000000-0000-0000-0000-000000027201'::uuid,
        '00000000-0000-0000-0000-000000027202'::uuid,
        '00000000-0000-0000-0000-000000027203'::uuid,
        '00000000-0000-0000-0000-000000027204'::uuid,
        '00000000-0000-0000-0000-000000027205'::uuid,
        '00000000-0000-0000-0000-000000027206'::uuid,
        '00000000-0000-0000-0000-000000027207'::uuid,
        '00000000-0000-0000-0000-000000027208'::uuid
      ]) as p(id),
      lateral public.post_like(p.id, '00000000-0000-0000-0000-000000027102'::uuid, true) as l
     where l.liked
  $$,
  $$ values ('00000000-0000-0000-0000-000000027201'::uuid, true) $$,
  'post_like accepts only the published-dated row'
);

-- ---------------------------------------------------------------------------
-- Door 4: post_comment_create, as the service role
-- ---------------------------------------------------------------------------

select results_eq(
  $$
    select p.id
      from unnest(array[
        '00000000-0000-0000-0000-000000027201'::uuid,
        '00000000-0000-0000-0000-000000027202'::uuid,
        '00000000-0000-0000-0000-000000027203'::uuid,
        '00000000-0000-0000-0000-000000027204'::uuid,
        '00000000-0000-0000-0000-000000027205'::uuid,
        '00000000-0000-0000-0000-000000027206'::uuid,
        '00000000-0000-0000-0000-000000027207'::uuid,
        '00000000-0000-0000-0000-000000027208'::uuid
      ]) as p(id)
      cross join lateral public.post_comment_create(
        p.id,
        '00000000-0000-0000-0000-000000027102'::uuid,
        'probe comment'
      ) as created
  $$,
  $$ values ('00000000-0000-0000-0000-000000027201'::uuid) $$,
  'post_comment_create accepts only the published-dated row'
);

-- ---------------------------------------------------------------------------
-- Door 5: post_engagement_counts, as anon
-- ---------------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select results_eq(
  $$
    select post_id
      from public.post_engagement_counts(array[
        '00000000-0000-0000-0000-000000027201'::uuid,
        '00000000-0000-0000-0000-000000027202'::uuid,
        '00000000-0000-0000-0000-000000027203'::uuid,
        '00000000-0000-0000-0000-000000027204'::uuid,
        '00000000-0000-0000-0000-000000027205'::uuid,
        '00000000-0000-0000-0000-000000027206'::uuid,
        '00000000-0000-0000-0000-000000027207'::uuid,
        '00000000-0000-0000-0000-000000027208'::uuid
      ])
  $$,
  $$ values ('00000000-0000-0000-0000-000000027201'::uuid) $$,
  'post_engagement_counts answers only for the published-dated row'
);

-- ---------------------------------------------------------------------------
-- Door 6: post_comments_page, as the service role
-- ---------------------------------------------------------------------------

reset role;
set local role service_role;

select results_eq(
  $$
    select p.id
      from unnest(array[
        '00000000-0000-0000-0000-000000027201'::uuid,
        '00000000-0000-0000-0000-000000027202'::uuid,
        '00000000-0000-0000-0000-000000027203'::uuid,
        '00000000-0000-0000-0000-000000027204'::uuid,
        '00000000-0000-0000-0000-000000027205'::uuid,
        '00000000-0000-0000-0000-000000027206'::uuid,
        '00000000-0000-0000-0000-000000027207'::uuid,
        '00000000-0000-0000-0000-000000027208'::uuid
      ]) as p(id)
     where exists (
       select 1
         from public.post_comments_page(p.id, null, null, null, 20)
     )
  $$,
  $$ values ('00000000-0000-0000-0000-000000027201'::uuid) $$,
  'post_comments_page answers only for the published-dated row'
);

-- ---------------------------------------------------------------------------
-- Door 7: comment_can_see_post (the realtime presence gate)
-- ---------------------------------------------------------------------------

reset role;

select results_eq(
  $$
    select p.id
      from unnest(array[
        '00000000-0000-0000-0000-000000027201'::uuid,
        '00000000-0000-0000-0000-000000027202'::uuid,
        '00000000-0000-0000-0000-000000027203'::uuid,
        '00000000-0000-0000-0000-000000027204'::uuid,
        '00000000-0000-0000-0000-000000027205'::uuid,
        '00000000-0000-0000-0000-000000027206'::uuid,
        '00000000-0000-0000-0000-000000027207'::uuid,
        '00000000-0000-0000-0000-000000027208'::uuid
      ]) as p(id)
     where private.comment_can_see_post(p.id)
  $$,
  $$ values ('00000000-0000-0000-0000-000000027201'::uuid) $$,
  'comment_can_see_post answers only for the published-dated row'
);

-- ---------------------------------------------------------------------------
-- The published_at guard refuses the null-date state
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    insert into public.posts
      (id, author_id, slug, content, status, community_visible)
    values (
      '00000000-0000-0000-0000-000000027209',
      '00000000-0000-0000-0000-000000027102',
      'vis-trigger-null',
      'refused',
      'published',
      true
    )
  $$,
  '23514',
  'a published post needs published_at',
  'a published insert without published_at is refused'
);

select throws_ok(
  $$
    update public.posts
       set published_at = null
     where id = '00000000-0000-0000-0000-000000027201'
  $$,
  '23514',
  'a published post needs published_at',
  'clearing a published row''s date is refused'
);

select * from finish();

rollback;
