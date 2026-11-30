-- ============================================================
-- The audit trail a member can read (ADR-0180 consequences, #1439)
--
-- `chat_agent_actions` is read today only by conversation, because a card
-- belongs to its thread. The account's list is a different question: which of
-- *my* actions ran, why, and what did they answer? The row has no user_id, so
-- this page deliberately does not widen the table's RLS. It is a bounded
-- function that checks the caller and the owner before it reads a row.
--
-- The boundary is three predicates, all required:
--   auth.uid() = p_user_id                    (a caller cannot name someone else)
--   conversation.kind = 'agent' and created_by = the caller (only own threads)
--   resolved_by is null or the caller         (never another member's answer)
-- A granted row also has to name a grant that belongs to the caller.
--
-- Product is not a column: it is the registry's owner for the tool, supplied
-- as a JSON map from the one service that reads the registry. A remote app's
-- tool is the store's, and a tool the registry no longer knows is the
-- assistant's — neither is inferred in SQL.
--
-- Rollback:
--   drop function if exists public.agent_action_audit_page(uuid, text, text, jsonb, timestamptz, uuid, integer);
-- ============================================================

create or replace function public.agent_action_audit_page(
  p_user_id uuid,
  p_product text,
  p_outcome text,
  p_tool_products jsonb,
  p_before timestamptz,
  p_before_id uuid,
  p_limit integer
)
returns setof public.chat_agent_actions
language sql
stable
security definer
set search_path = public
as $$
  select a.*
    from public.chat_agent_actions a
    join public.chat_conversations c on c.id = a.conversation_id
   where auth.uid() is not null
     and auth.uid() = p_user_id
     and c.kind = 'agent'
     and c.created_by = p_user_id
     and (a.resolved_by is null or a.resolved_by = p_user_id)
     and (
       a.grant_id is null
       or exists (
         select 1 from public.agent_tool_grants g
          where g.id = a.grant_id and g.user_id = p_user_id
       )
     )
     and (p_outcome is null or p_outcome = '' or a.status = p_outcome)
     and (
       p_product is null or p_product = ''
       or coalesce(
            p_tool_products ->> a.tool,
            case when a.tool like 'app:%' then 'mcp-store' else 'assistant' end
          ) = p_product
     )
     and (
       p_before is null
       or p_before_id is null
       or (a.created_at, a.id) < (p_before, p_before_id)
     )
   order by a.created_at desc, a.id desc
   -- One row past the limit is on purpose: the repository turns it into the
   -- next cursor and never sends it to the page.
   limit least(greatest(coalesce(p_limit, 50), 1), 101)
$$;

comment on function public.agent_action_audit_page(
  uuid, text, text, jsonb, timestamptz, uuid, integer
) is
  'At most p_limit + 1 audit rows of one member, newest first, strictly before the (created_at, id) cursor.';

revoke all on function public.agent_action_audit_page(
  uuid, text, text, jsonb, timestamptz, uuid, integer
) from public, anon, authenticated;

grant execute on function public.agent_action_audit_page(
  uuid, text, text, jsonb, timestamptz, uuid, integer
) to authenticated;
