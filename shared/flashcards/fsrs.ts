import { fsrs, State, type Card as SchedulerCard, type Grade } from 'ts-fsrs';

import type { Flashcard, FlashcardGrade, FlashcardState } from '@/shared/contracts/flashcards';

/**
 * The scheduler, in one place (ADR-0259).
 *
 * FSRS runs wherever the review happens: on the device when it is offline, and
 * on the server when a graded review is replayed, because the server must be
 * able to answer the same state for a second device. Both call this module, so
 * the two cannot drift.
 *
 * The defaults are the algorithm's published ones with fuzz off: a queue whose
 * dates wander by a random interval is impossible to test, and the product is
 * about a member meeting today's cards, not about spreading load across a fleet.
 * Desired retention is 0.90; per-member optimisation is a later pass over the
 * review log, never a second scheduler.
 */

/**
 * `fsrs()` is the FSRS-6 scheduler. ts-fsrs 6 added `DefaultScheduler`, whose
 * default model is FSRS-7; a dependency bump must not change the intervals a
 * member's existing cards were scheduled on, so the model stays pinned here
 * until the product decides to move it (a behaviour change, not an upgrade).
 */
const scheduler = fsrs({ request_retention: 0.9, enable_fuzz: false });

const MS_PER_DAY = 86_400_000;

/**
 * Whole 24-hour days since the previous review, floored like the scheduler's
 * own elapsed time and never negative. ts-fsrs 6 removed `elapsed_days` from
 * the card and the log ("derive elapsed time from actual review timestamps"),
 * so the review row the product stores is derived here instead.
 */
function elapsedDays(card: Flashcard, now: Date): number {
  if (!card.lastReviewedAt) return 0;
  const since = now.getTime() - new Date(card.lastReviewedAt).getTime();
  return Math.max(0, Math.floor(since / MS_PER_DAY));
}

const TO_SCHEDULER_STATE: Record<FlashcardState, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};

const FROM_SCHEDULER_STATE: Record<State, FlashcardState> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
};

/** The scheduling fields a review writes onto the card. */
export interface FlashcardSchedule {
  state: FlashcardState;
  dueAt: string;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  lastReviewedAt: string;
}

/** The append-only row a review adds. */
export interface FlashcardReviewLog {
  rating: FlashcardGrade;
  stateBefore: FlashcardState;
  stateAfter: FlashcardState;
  elapsedDays: number;
  scheduledDays: number;
  stability: number;
  difficulty: number;
  reviewedAt: string;
}

export interface FlashcardReviewResult {
  card: FlashcardSchedule;
  log: FlashcardReviewLog;
}

/** A card that has never been graded. */
export interface NewFlashcardSchedule {
  state: 'new';
  dueAt: null;
  stability: null;
  difficulty: null;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  lastReviewedAt: null;
}

export function newFlashcardSchedule(): NewFlashcardSchedule {
  return {
    state: 'new',
    dueAt: null,
    stability: null,
    difficulty: null,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
  };
}

/**
 * Grade one card at `now` and return both halves: the card's next state and the
 * log row. The card's stored state is the input, so a replay of the same grade
 * on the same stored state always schedules the same interval.
 */
export function scheduleReview(
  card: Flashcard,
  rating: FlashcardGrade,
  now: Date
): FlashcardReviewResult {
  const input: SchedulerCard = {
    // `due` is irrelevant for a card that has never been reviewed; the previous
    // due date is what the scheduler reads for an elapsed interval.
    due: card.dueAt ? new Date(card.dueAt) : now,
    stability: card.stability ?? 0,
    difficulty: card.difficulty ?? 0,
    scheduled_days: card.scheduledDays,
    learning_steps: card.learningSteps,
    reps: card.reps,
    lapses: card.lapses,
    state: TO_SCHEDULER_STATE[card.state],
    last_review: card.lastReviewedAt ? new Date(card.lastReviewedAt) : undefined,
  };

  const { card: next, log } = scheduler.next(input, now, rating as Grade);
  const reviewedAt = now.toISOString();

  return {
    card: {
      state: FROM_SCHEDULER_STATE[next.state],
      dueAt: next.due.toISOString(),
      stability: next.stability,
      difficulty: next.difficulty,
      scheduledDays: next.scheduled_days,
      learningSteps: next.learning_steps,
      reps: next.reps,
      lapses: next.lapses,
      lastReviewedAt: reviewedAt,
    },
    log: {
      rating,
      stateBefore: card.state,
      stateAfter: FROM_SCHEDULER_STATE[next.state],
      elapsedDays: elapsedDays(card, now),
      scheduledDays: log.scheduled_days,
      stability: log.stability,
      difficulty: log.difficulty,
      reviewedAt,
    },
  };
}
