-- The forward picker resolves a peer's active direct chat in one batch read
-- (#2740).
--
-- `searchForwardMembers` asked for the directory's ten results and then ran four
-- single-peer reads for each one (`direct_key` lookup, conversation, roster and
-- block list), 41 queries per 250 ms typing pause in the worst case. Direct
-- threads are unique by pair (`chat_direct_key_idx`), so the whole question is
-- one join over the requested peers' active two-row conversations: a peer is
-- answered only when their direct thread is active, unarchived, still keyed to
-- exactly two roster rows, and both the viewer and the peer are `active`.
--
-- Blocks stay out of this function: the service asks `blockedAmong` once for
-- the same candidate list and filters the map, so both predicates are evaluated
-- exactly once per search.
--
-- Rollback:
--   drop function if exists public.resolve_active_direct_peers(uuid, uuid[]);

create or replace function public.resolve_active_direct_peers(
  p_viewer_id uuid,
  p_peer_ids uuid[]
)
returns table (
  peer_id uuid,
  conversation_id uuid
)
language plpgsql
stable
security definer
set search_path = 'public'
as $$
begin
  if p_viewer_id is null then
    raise exception 'a member is required' using errcode = '22023';
  end if;

  -- The service-role path has no auth.uid(); a member may only resolve their
  -- own forward targets.
  if auth.uid() is not null and auth.uid() <> p_viewer_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select peer.user_id, c.id
      from public.chat_participants me
      join public.chat_conversations c
        on c.id = me.conversation_id
       and c.kind = 'direct'
       and c.status = 'active'
       and c.archived_at is null
       and c.direct_key is not null
      join public.chat_participants peer
        on peer.conversation_id = c.id
       and peer.user_id = any(coalesce(p_peer_ids, '{}'::uuid[]))
       and peer.user_id <> p_viewer_id
       and peer.status = 'active'
     where me.user_id = p_viewer_id
       and me.status = 'active'
     order by peer.user_id;
end;
$$;

revoke all on function public.resolve_active_direct_peers(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.resolve_active_direct_peers(uuid, uuid[]) to authenticated, service_role;
