-- ============================================================
-- One public-post predicate for every door (#2710)
--
-- "Is this post public?" was restated in seven SQL definitions and nine
-- TypeScript query sites, and the copies disagreed: the feed admitted a
-- published post whose `published_at` was null while the counter RPC and the
-- comment policy rejected it. This migration makes
-- `private.post_is_public(status, community_visible, deleted_at, published_at)`
-- the only place the rule is written in SQL; every policy, SECURITY DEFINER
-- function and write gate calls it.
--
-- The rule is published-only, with a real, past publication date:
--
--   status = 'published'
--   and community_visible is true
--   and deleted_at is null
--   and published_at is not null
--   and published_at <= now()
--
-- A scheduled post is NOT public before `publish_due_scheduled_posts` promotes
-- it (every five minutes): promotion is what enforces the published cap and
-- spends the publish credit, and exposing the row earlier would bypass both.
-- `publish_at` is therefore deliberately absent from the predicate.
--
-- A published row with `published_at IS NULL` is not public either. The one
-- live row in that state is backfilled from `created_at`, and a trigger refuses
-- a new published row without a date so the state cannot come back.
--
-- The TypeScript mirror is `backend/repositories/blogpress/public-post-filter.ts`,
-- used by the feed repository and the engagement repository. The pgtap matrix
-- `supabase/tests/public_post_visibility_test.sql` asks every door the same
-- question for all eight post states.
--
-- Rollback:
--   (restore the previous definitions from)
--   supabase/migrations/20261208130000_hide_deleted_posts_from_public_read.sql (posts policy)
--   supabase/migrations/20261212120000_post_engagement.sql (post_comments policy, post_like)
--   supabase/migrations/20261220000000_scope_public_counter_rpcs.sql (post_engagement_counts)
--   supabase/migrations/20261228000000_post_comments_block_aware_reads.sql (post_comments_page)
--   supabase/migrations/20261229000001_comment_write_gate.sql (post_comment_create)
--   supabase/migrations/20270219000000_comment_presence_channel.sql (comment_can_see_post)
--   drop trigger if exists require_published_post_date on public.posts;
--   drop function if exists private.require_published_post_date();
--   drop function if exists private.post_is_public(public.post_status, boolean, timestamptz, timestamptz);
-- ============================================================

-- ------------------------------------------------------------
-- The one predicate
-- ------------------------------------------------------------

create or replace function private.post_is_public(
  p_status public.post_status,
  p_community_visible boolean,
  p_deleted_at timestamptz,
  p_published_at timestamptz
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    p_status = 'published'
    and p_community_visible is true
    and p_deleted_at is null
    and p_published_at is not null
    and p_published_at <= now(),
    false
  );
$$;

revoke all on function private.post_is_public(public.post_status, boolean, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function private.post_is_public(public.post_status, boolean, timestamptz, timestamptz)
  to anon, authenticated, service_role;

comment on function private.post_is_public(public.post_status, boolean, timestamptz, timestamptz) is
  'Whether a post row is public at this instant: published, visible, not deleted and published_at in the past. The one owner of the rule (#2710).';

-- ------------------------------------------------------------
-- Backfill the live row, then refuse the state from coming back
-- ------------------------------------------------------------

update public.posts p
   set published_at = coalesce(p.published_at, p.created_at)
 where p.status = 'published'
   and p.published_at is null;

create or replace function private.require_published_post_date()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and new.published_at is null then
    raise exception 'a published post needs published_at' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.require_published_post_date() from public, anon, authenticated;

drop trigger if exists require_published_post_date on public.posts;
create trigger require_published_post_date
  before insert or update on public.posts
  for each row execute function private.require_published_post_date();

-- ------------------------------------------------------------
-- Read policies
-- ------------------------------------------------------------

drop policy if exists posts_select_own_or_published on public.posts;
create policy "posts_select_own_or_published"
  on public.posts
  for select
  to public
  using (
    (select auth.uid()) = author_id
    or private.post_is_public(status, community_visible, deleted_at, published_at)
  );

drop policy if exists "Published post comments are public" on public.post_comments;
create policy "Published post comments are public"
  on public.post_comments
  for select
  to anon, authenticated
  using (
    deleted_at is null
    and exists (
      select 1
        from public.posts p
       where p.id = post_comments.post_id
         and private.post_is_public(p.status, p.community_visible, p.deleted_at, p.published_at)
    )
  );

-- ------------------------------------------------------------
-- Write functions and SECURITY DEFINER reads
-- ------------------------------------------------------------

create or replace function public.post_like(
  p_post_id uuid,
  p_user_id uuid,
  p_like boolean
)
returns table (liked boolean, like_count bigint)
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_like boolean := coalesce(p_like, true);
  v_post public.posts%rowtype;
begin
  if p_user_id is null then
    raise exception 'post_like: a member is required' using errcode = '28000';
  end if;

  -- Only a post a reader could open may be liked: a draft, a tombstone, a
  -- hidden post or one not yet public is not there to be reacted to.
  select p.* into v_post
    from public.posts p
   where p.id = p_post_id
     and private.post_is_public(p.status, p.community_visible, p.deleted_at, p.published_at)
   limit 1;

  if v_post.id is null then
    return query select false, 0::bigint;
    return;
  end if;

  if v_like then
    insert into public.post_likes (post_id, user_id)
    values (p_post_id, p_user_id)
    on conflict (post_id, user_id) do nothing;
  else
    delete from public.post_likes
     where post_id = p_post_id
       and user_id = p_user_id;
  end if;

  return query
    select
      exists (
        select 1 from public.post_likes l
         where l.post_id = p_post_id and l.user_id = p_user_id
      ),
      (select count(*) from public.post_likes l where l.post_id = p_post_id);
end;
$$;

revoke all on function public.post_like(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.post_like(uuid, uuid, boolean) to service_role;

create or replace function public.post_engagement_counts(p_post_ids uuid[])
returns table (post_id uuid, like_count bigint, comment_count bigint)
language sql
stable
security definer
set search_path = 'public'
as $$
  select
    ids.post_id,
    coalesce(likes.total, 0)::bigint,
    coalesce(comments.total, 0)::bigint
  from unnest(p_post_ids) as ids(post_id)
  join public.posts p on p.id = ids.post_id
  left join (
    select l.post_id, count(*) as total
      from public.post_likes l
     where l.post_id = any (p_post_ids)
     group by l.post_id
  ) likes on likes.post_id = ids.post_id
  left join (
    select c.post_id, count(*) as total
      from public.post_comments c
     where c.post_id = any (p_post_ids)
       and c.deleted_at is null
     group by c.post_id
  ) comments on comments.post_id = ids.post_id
 where private.post_is_public(p.status, p.community_visible, p.deleted_at, p.published_at);
$$;

revoke all on function public.post_engagement_counts(uuid[]) from public;
grant execute on function public.post_engagement_counts(uuid[]) to anon, authenticated, service_role;

create or replace function public.post_comments_page(
  p_post_id uuid,
  p_viewer_id uuid,
  p_cursor_at timestamptz,
  p_cursor_id uuid,
  p_limit integer
)
returns table (
  id uuid,
  author_id uuid,
  body text,
  created_at timestamptz,
  edited_at timestamptz
)
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  -- SECURITY DEFINER bypasses the table's RLS, so the public-post test comes
  -- from the one predicate every other door calls.
  return query
    select c.id, c.author_id, c.body, c.created_at, c.edited_at
      from public.post_comments c
     where c.post_id = p_post_id
       and c.deleted_at is null
       and exists (
         select 1
           from public.posts p
          where p.id = c.post_id
            and private.post_is_public(p.status, p.community_visible, p.deleted_at, p.published_at)
       )
       and (p_viewer_id is null or private.not_blocked_with(c.author_id, p_viewer_id))
       and (
         p_cursor_at is null
         or (c.created_at, c.id) < (p_cursor_at, p_cursor_id)
       )
     order by c.created_at desc, c.id desc
     limit v_limit + 1;
end;
$$;

revoke all on function public.post_comments_page(uuid, uuid, timestamptz, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.post_comments_page(uuid, uuid, timestamptz, uuid, integer)
  to service_role;

create or replace function public.post_comment_create(
  p_post_id uuid,
  p_author_id uuid,
  p_body text
)
returns table (id uuid, created_at timestamptz, comment_count bigint)
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_post public.posts%rowtype;
  v_row public.post_comments%rowtype;
  v_gate text;
begin
  if p_author_id is null then
    raise exception 'post_comment_create: a member is required' using errcode = '28000';
  end if;

  if v_body = '' then
    raise exception 'post_comment_create: an empty comment' using errcode = '22023';
  end if;

  if char_length(v_body) > 2000 then
    raise exception 'post_comment_create: the comment is too long' using errcode = '22001';
  end if;

  select p.* into v_post
    from public.posts p
   where p.id = p_post_id
     and private.post_is_public(p.status, p.community_visible, p.deleted_at, p.published_at)
   limit 1;

  if v_post.id is null then
    return;
  end if;

  v_gate := public.post_comment_write_gate(p_post_id, p_author_id);
  if v_gate <> 'ok' then
    raise exception 'post_comment_create: %', v_gate using errcode = '28000';
  end if;

  insert into public.post_comments (post_id, author_id, body)
  values (p_post_id, p_author_id, v_body)
  returning * into v_row;

  return query
    select v_row.id, v_row.created_at,
           (select count(*) from public.post_comments c
             where c.post_id = p_post_id and c.deleted_at is null);
end;
$$;

revoke all on function public.post_comment_create(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.post_comment_create(uuid, uuid, text) to service_role;

create or replace function private.comment_can_see_post(p_post uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_post is not null
     and exists (
       select 1
         from public.posts p
        where p.id = p_post
          and private.post_is_public(p.status, p.community_visible, p.deleted_at, p.published_at)
     );
$$;

revoke all on function private.comment_can_see_post(uuid) from public, anon, authenticated;
grant execute on function private.comment_can_see_post(uuid) to authenticated;
