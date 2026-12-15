-- ============================================================
-- One block predicate: `private.not_blocked_with` everywhere (#2551)
--
-- ADR-0217 decision 2 states the product rule in one sentence: a block hides
-- the author in both directions and refuses the write. `private.not_blocked_with`
-- is the canonical security-definer helper for that rule, and two reads already
-- call it. Three write functions restated the predicate inline instead, and the
-- chat copy had drifted to one direction only: it checked whether a peer had
-- blocked the writer, never whether the writer had blocked the peer.
--
-- This migration makes `private.not_blocked_with` the only place the block
-- predicate is written in SQL. The three functions keep their signatures,
-- ownership and grants; only their block checks change to call the helper.
--
-- Rollback:
--   (restore the previous definitions from)
--   supabase/migrations/20261129120000_follow_edge_one_function.sql (follow_edge)
--   supabase/migrations/20261128120000_community_follows.sql (chat_can_write)
--   supabase/migrations/20261229000001_comment_write_gate.sql (post_comment_write_gate)
-- ============================================================

create or replace function public.follow_edge(
  p_follower_id uuid,
  p_username text,
  p_follow boolean
)
returns table (
  outcome text,
  target_id uuid,
  wrote boolean,
  viewer_name text,
  viewer_username text,
  target_followers bigint,
  target_following bigint
)
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_target public.users%rowtype;
  v_follow boolean := coalesce(p_follow, true);
  v_outcome text := 'ok';
  v_wrote boolean := false;
  v_rows integer;
  v_viewer_name text;
  v_viewer_username text;
  v_followers bigint;
  v_following bigint;
begin
  -- "Not a member the directory lists" answers the same not_found as "no such
  -- handle": a hidden or unconfirmed row must not be distinguishable from an
  -- absent one here, or this call becomes the way to find them.
  select u.*
    into v_target
    from public.users u
   where u.username = lower(btrim(p_username))
   limit 1;

  if v_target.id is null or v_target.verified is not true or v_target.is_hidden is true then
    return query
      select 'not_found'::text, null::uuid, false, null::text, null::text, 0::bigint, 0::bigint;
    return;
  end if;

  if v_target.id = p_follower_id then
    v_outcome := 'self';
  elsif v_follow then
    -- A block in either direction forbids the edge. Blocking already severs an
    -- existing edge in trg_sever_follows_on_block; this is about the write.
    if not private.not_blocked_with(p_follower_id, v_target.id) then
      v_outcome := 'blocked';
    end if;
  end if;

  if v_outcome = 'ok' then
    if v_follow then
      -- The pair is the primary key, so the conflict is the repeat: a call that
      -- writes no row is one whose recipient has been told already. Two
      -- concurrent follows of one pair still insert once, and exactly one of
      -- them is told it is new.
      insert into public.follows (follower_id, followee_id)
      values (p_follower_id, v_target.id)
      on conflict (follower_id, followee_id) do nothing;

      get diagnostics v_rows = row_count;
      v_wrote := v_rows > 0;

      -- Only the call that wrote the edge names the follower: the notification
      -- is the one thing about a follow that needs the viewer's row at all.
      if v_wrote then
        select u.name, u.username
          into v_viewer_name, v_viewer_username
          from public.users u
         where u.id = p_follower_id;
      end if;
    else
      delete from public.follows
       where follower_id = p_follower_id
         and followee_id = v_target.id;
    end if;
  end if;

  -- After the write, so the header updates from this answer instead of asking
  -- again. The same two numbers `follow_counts` aggregates, for one member.
  select (select count(*) from public.follows f where f.followee_id = v_target.id),
         (select count(*) from public.follows f where f.follower_id = v_target.id)
    into v_followers, v_following;

  return query
    select v_outcome, v_target.id, v_wrote, v_viewer_name, v_viewer_username, v_followers, v_following;
end;
$$;

revoke all on function public.follow_edge(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.follow_edge(uuid, text, boolean) to service_role;

create or replace function private.chat_can_write(
  p_conversation_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = 'public'
as $$
  select private.chat_is_participant(p_conversation_id, p_user_id)
     and not exists (
       select 1
         from public.chat_participants peer
        where peer.conversation_id = p_conversation_id
          and peer.user_id <> p_user_id
          and not private.not_blocked_with(peer.user_id, p_user_id)
     );
$$;

revoke all on function private.chat_can_write(uuid, uuid) from public, anon, authenticated;
grant execute on function private.chat_can_write(uuid, uuid) to authenticated;

create or replace function public.post_comment_write_gate(p_post_id uuid, p_author_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_verified boolean;
  v_post_author_id uuid;
begin
  select u.verified into v_verified
    from public.users u
   where u.id = p_author_id;

  if coalesce(v_verified, false) = false then
    return 'unverified';
  end if;

  select p.author_id into v_post_author_id
    from public.posts p
   where p.id = p_post_id;

  -- RLS on `blocks` only shows a member the rows they wrote, so this check must
  -- run security definer: a caller-evaluated policy would see one half only.
  if v_post_author_id is not null
     and not private.not_blocked_with(p_author_id, v_post_author_id) then
    return 'blocked';
  end if;

  return 'ok';
end;
$$;

revoke all on function public.post_comment_write_gate(uuid, uuid) from public, anon, authenticated;
grant execute on function public.post_comment_write_gate(uuid, uuid) to service_role;
