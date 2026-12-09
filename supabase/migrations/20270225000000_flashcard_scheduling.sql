-- ============================================================
-- The scheduler's two missing columns, and the one review transaction
--
-- The foundation (20270223000000) stored the state FSRS reads across a review:
-- due, stability, difficulty, reps, lapses and the last review. FSRS' short-term
-- learning also needs two more numbers — which step of the (re)learning ladder
-- the card is on, and the last scheduled interval in days — or every review
-- restarts the ladder and the log's interval is wrong.
--
-- The second half is the replay rule. A grade is two rows (the log and the card),
-- and an Outbox replay must not apply the same grade twice. `record_flashcard_review`
-- inserts the log first with `on conflict (id) do nothing`; only when the row is
-- new does it move the card, and both happen in one transaction. A replayed
-- review answers false and changes nothing.
--
-- Rollback:
--   drop function if exists public.record_flashcard_review(
--     uuid, uuid, uuid, smallint, text, text, integer, integer, double precision,
--     double precision, timestamptz, integer, integer, integer, timestamptz,
--     timestamptz);
--   alter table public.flashcards
--     drop column if exists scheduled_days,
--     drop column if exists learning_steps;
-- ============================================================

alter table public.flashcards
  add column if not exists scheduled_days integer not null default 0
    check (scheduled_days >= 0),
  add column if not exists learning_steps integer not null default 0
    check (learning_steps >= 0);

comment on column public.flashcards.scheduled_days is
  'The interval the last grade scheduled, in days; FSRS reads it when the next grade lands.';
comment on column public.flashcards.learning_steps is
  'The (re)learning ladder position; without it every grade restarts the steps.';

-- ------------------------------------------------------------
-- One grade, one transaction, one replay no-op
-- ------------------------------------------------------------

create or replace function public.record_flashcard_review(
  p_user_id uuid,
  p_review_id uuid,
  p_card_id uuid,
  p_rating smallint,
  p_state_before text,
  p_state_after text,
  p_elapsed_days integer,
  p_scheduled_days integer,
  p_stability double precision,
  p_difficulty double precision,
  p_due_at timestamptz,
  p_reps integer,
  p_lapses integer,
  p_learning_steps integer,
  p_last_reviewed_at timestamptz,
  p_reviewed_at timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = 'public'
as $$
declare
  v_inserted uuid;
begin
  -- The session is the owner; a member may only grade their own card. The RLS
  -- policies below repeat the check, because this function is invoker, not a
  -- definer escape hatch.
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.flashcard_reviews (
    id, user_id, card_id, client_id, rating,
    state_before, state_after, elapsed_days, scheduled_days,
    stability, difficulty, reviewed_at
  ) values (
    p_review_id, p_user_id, p_card_id, p_review_id, p_rating,
    p_state_before, p_state_after, p_elapsed_days, p_scheduled_days,
    p_stability, p_difficulty, p_reviewed_at
  )
  on conflict (id) do nothing
  returning id into v_inserted;

  -- Already recorded: this is the same grade arriving twice, so the card must
  -- not move again.
  if v_inserted is null then
    return false;
  end if;

  update public.flashcards
     set state = p_state_after,
         due_at = p_due_at,
         stability = p_stability,
         difficulty = p_difficulty,
         scheduled_days = p_scheduled_days,
         learning_steps = p_learning_steps,
         reps = p_reps,
         lapses = p_lapses,
         last_reviewed_at = p_last_reviewed_at,
         -- A replay can be older than a content edit; the row's write stamp
         -- never walks backwards.
         updated_at = greatest(updated_at, p_reviewed_at)
   where id = p_card_id and user_id = p_user_id and deleted_at is null;

  if not found then
    raise exception 'unknown card' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function public.record_flashcard_review(
  uuid, uuid, uuid, smallint, text, text, integer, integer, double precision,
  double precision, timestamptz, integer, integer, integer, timestamptz, timestamptz
) from public, anon;

grant execute on function public.record_flashcard_review(
  uuid, uuid, uuid, smallint, text, text, integer, integer, double precision,
  double precision, timestamptz, integer, integer, integer, timestamptz, timestamptz
) to authenticated, service_role;

comment on function public.record_flashcard_review(
  uuid, uuid, uuid, smallint, text, text, integer, integer, double precision,
  double precision, timestamptz, integer, integer, integer, timestamptz, timestamptz
) is
  'Records one grade and moves its card atomically; a replayed review id answers false and moves nothing.';
