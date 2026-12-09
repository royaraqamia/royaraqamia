-- ============================================================
-- One imported deck, in one transaction (ADR-0259, phase 5)
--
-- Importing an `.apkg` is the one path that writes more than a row at a time:
-- a deck and up to ten thousand cards. Two rules have to hold whatever the
-- package contains.
--
-- 1. **All or nothing.** A deck without its cards is a screen with no work in
--    it; a prefix of a deck is worse, because nothing says which cards are
--    missing. The deck's insert and every card's insert happen inside this one
--    function, so the statement is the transaction: a refusal on any row —
--    the ceiling trigger is the one that can refuse here — rolls the deck back
--    with it.
-- 2. **A replay is a no-op.** The device mints the deck's id before it uploads
--    (ADR-0029), so an upload retried after a lost answer finds its own deck
--    and answers with what that import already wrote. Nothing is written twice.
--
-- The ceiling is checked before this function is called (`PlanGate`, ADR-0075),
-- because the numbers live in `plan_limits`, which only the service role reads.
-- The create-time trigger still fires on each row and remains the backstop for
-- two imports racing for the last slots.
--
-- Rollback:
--   drop function if exists public.import_flashcard_deck(uuid, uuid, text, jsonb);
-- ============================================================

create or replace function public.import_flashcard_deck(
  p_user_id uuid,
  p_deck_id uuid,
  p_title text,
  p_cards jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = 'public'
as $$
declare
  v_existing public.flashcard_decks;
  v_base text;
  v_title text;
  v_suffix integer := 1;
  v_total integer;
  v_cards integer := 0;
begin
  -- The session is the owner; RLS repeats this on both inserts, because the
  -- function is invoker, not a definer escape hatch.
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_existing
    from public.flashcard_decks
   where id = p_deck_id
     and user_id = p_user_id;

  -- This upload already landed. Answer with what it wrote, and write nothing.
  if v_existing.id is not null and v_existing.deleted_at is null then
    select count(*)::integer into v_cards
      from public.flashcards
     where deck_id = p_deck_id
       and user_id = p_user_id
       and deleted_at is null;

    return jsonb_build_object(
      'deckId', v_existing.id,
      'title', v_existing.title,
      'cards', v_cards,
      'replayed', true
    );
  end if;

  v_total := coalesce(jsonb_array_length(p_cards), 0);
  if v_total = 0 then
    raise exception 'an import needs at least one card' using errcode = '22023';
  end if;

  -- The deck is named after the file. A second import of the same name is a
  -- second deck, never a merge into the first one (ADR-0259).
  v_base := left(coalesce(nullif(btrim(p_title), ''), 'مجموعة مستوردة'), 190);
  v_title := v_base;
  while exists (
    select 1 from public.flashcard_decks
     where user_id = p_user_id
       and deleted_at is null
       and title = v_title
       and id <> p_deck_id
  ) loop
    v_suffix := v_suffix + 1;
    v_title := v_base || ' (' || v_suffix::text || ')';
  end loop;

  if v_existing.id is not null then
    -- The member deleted this deck and is importing the same file again with
    -- the same id: the row comes back, and its cards do too.
    update public.flashcard_decks
       set title = v_title,
           deleted_at = null,
           updated_at = now()
     where id = p_deck_id
       and user_id = p_user_id;
  else
    insert into public.flashcard_decks (id, user_id, client_id, title)
    values (p_deck_id, p_user_id, p_deck_id, v_title);
  end if;

  -- One statement for every card, so the ceiling trigger refuses the batch as
  -- a whole instead of after a prefix of it. The row's own id is what the
  -- device keys on when the pull brings these cards back.
  insert into public.flashcards (user_id, deck_id, kind, front, back)
  select p_user_id, p_deck_id, c.kind, c.front, c.back
    from jsonb_to_recordset(p_cards) as c(kind text, front text, back text);

  get diagnostics v_cards = row_count;

  return jsonb_build_object(
    'deckId', p_deck_id,
    'title', v_title,
    'cards', v_cards,
    'replayed', false
  );
end;
$$;

comment on function public.import_flashcard_deck(uuid, uuid, text, jsonb) is
  'Writes one imported deck and its cards in one transaction (ADR-0259); a replayed deck id writes nothing.';

revoke all on function public.import_flashcard_deck(uuid, uuid, text, jsonb)
  from public, anon;
grant execute on function public.import_flashcard_deck(uuid, uuid, text, jsonb)
  to authenticated;
