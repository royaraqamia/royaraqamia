-- ============================================================
-- Comment typing is a private per-post channel (ADR 0250)
--
-- A keystroke is meaningless seconds later, so no row is written: the topic
-- carries only a member id and a state, and the reader expires it on a window.
-- Realtime authorises a private JOIN against the `select` policy, so the topic
-- is the post's comment field, `comment-presence:<post id>`, and both policies
-- admit only a signed-in member looking at a published, community-visible post.
-- A guest reads the comments but neither hears nor broadcasts a typing line.
--
-- Rollback:
--   drop policy if exists "Members hear a post's typing" on realtime.messages;
--   drop policy if exists "Members announce typing on a post" on realtime.messages;
--   drop function if exists private.comment_can_see_post(uuid);
--   drop function if exists private.comment_presence_post(text);
-- ============================================================

create or replace function private.comment_presence_post(p_topic text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_topic ~* '^comment-presence:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(p_topic, ':', 2)::uuid
    else null
  end;
$$;

revoke all on function private.comment_presence_post(text) from public, anon;
grant execute on function private.comment_presence_post(text) to authenticated;

comment on function private.comment_presence_post(text) is
  'The post a comment-presence topic belongs to, or null when the topic is not comment-presence:<uuid> (ADR 0250).';

-- SECURITY DEFINER: the policy runs as the joining member, who has no direct
-- SELECT on posts through this helper's schema. The helper answers one boolean
-- and exposes no post data (ADR-0167's shape, applied to a public surface).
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
          and p.status = 'published'
          and p.community_visible
          and p.deleted_at is null
          and p.published_at <= now()
     );
$$;

revoke all on function private.comment_can_see_post(uuid) from public, anon, authenticated;
grant execute on function private.comment_can_see_post(uuid) to authenticated;

comment on function private.comment_can_see_post(uuid) is
  'Whether the post exists in the public community feed at this instant (ADR 0250).';

do $$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages is not in this database; skipping the comment presence policies';
    return;
  end if;

  execute 'drop policy if exists "Members hear a post''s typing" on realtime.messages';
  execute $policy$
    create policy "Members hear a post's typing"
      on realtime.messages for select
      to authenticated
      using (
        realtime.messages.extension = 'broadcast'
        and private.comment_can_see_post(
          private.comment_presence_post((select realtime.topic()))
        )
      )
  $policy$;

  execute 'drop policy if exists "Members announce typing on a post" on realtime.messages';
  execute $policy$
    create policy "Members announce typing on a post"
      on realtime.messages for insert
      to authenticated
      with check (
        realtime.messages.extension = 'broadcast'
        and private.comment_can_see_post(
          private.comment_presence_post((select realtime.topic()))
        )
      )
  $policy$;
end $$;
