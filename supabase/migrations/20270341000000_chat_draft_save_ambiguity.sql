-- ============================================================
-- The chat draft save could not return its own columns
--
-- #2420 changed `save_chat_draft` to return `conversation_id` as well, but its
-- `RETURNS TABLE` declared OUT parameters named `body`, `attachments`,
-- `conversation_id` and `updated_at` — the same names as the columns in its
-- `RETURNING` clause. PL/pgSQL saw both a variable and a column for every one
-- of those bare names, so every save failed with:
--
--   42702: column reference "body" is ambiguous
--          It could refer to either a PL/pgSQL variable or a table column.
--
-- The controller maps that repository failure to the generic 500 sentence
-- («حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.»). On the phone the optimistic
-- draft row then also left the uploaded chips beside the local staged tiles,
-- so a failed draft save looked like duplicated attachments.
--
-- The fix is the directive Postgres provides for exactly this: `use_column`
-- reads an ambiguous bare identifier as the column. The OUT parameter names
-- are the RPC's response shape, so renaming them would rename the API fields.
--
-- Rollback: re-create the function from
-- 20270310000000_chat_draft_hidden_thread.sql (without the directive).
-- ============================================================

create or replace function public.save_chat_draft(
  p_scope_key text,
  p_conversation_id uuid default null,
  p_body text default null,
  p_attachments jsonb default null
)
returns table (
  body text,
  attachments jsonb,
  conversation_id uuid,
  updated_at timestamptz
)
language plpgsql
security invoker
set search_path = 'public'
as $$
#variable_conflict use_column
declare
  v_body        text;
  v_attachments jsonb;
  v_conversation_id uuid;
  v_updated_at  timestamptz;
begin
  insert into public.composer_drafts (
    user_id,
    scope_key,
    conversation_id,
    body,
    attachments,
    updated_at
  )
  values (
    (select auth.uid()),
    p_scope_key,
    p_conversation_id,
    coalesce(p_body, ''),
    coalesce(p_attachments, '[]'::jsonb),
    now()
  )
  on conflict (user_id, scope_key) do update
    set body = coalesce(p_body, composer_drafts.body),
        attachments = coalesce(p_attachments, composer_drafts.attachments),
        -- The first minted thread wins: a second mint that lands before the
        -- first save is refused by the service and swept if it happens, so the
        -- draft never silently moves its files to a different thread.
        conversation_id = coalesce(composer_drafts.conversation_id, excluded.conversation_id),
        updated_at = now()
  returning body, attachments, conversation_id, updated_at
    into v_body, v_attachments, v_conversation_id, v_updated_at;

  if btrim(v_body) = '' and jsonb_array_length(v_attachments) = 0 then
    delete from public.composer_drafts
     where user_id = (select auth.uid())
       and scope_key = p_scope_key;
    return;
  end if;

  return query select v_body, v_attachments, v_conversation_id, v_updated_at;
end;
$$;

revoke all on function public.save_chat_draft(text, uuid, text, jsonb) from public, anon;
grant execute on function public.save_chat_draft(text, uuid, text, jsonb) to authenticated;
