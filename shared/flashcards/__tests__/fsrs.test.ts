import { describe, expect, it } from 'vitest';

import type { Flashcard } from '@/shared/contracts/flashcards';
import { newFlashcardSchedule, scheduleReview } from '@/shared/flashcards/fsrs';

const NOW = new Date('2026-12-09T08:00:00.000Z');

function card(overrides: Partial<Flashcard> = {}): Flashcard {
  return {
    id: 'card-1',
    clientId: 'card-1',
    deckId: 'deck-1',
    kind: 'basic',
    front: 'سؤال',
    back: 'جواب',
    state: 'new',
    dueAt: null,
    stability: null,
    difficulty: null,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    deletedAt: null,
    ...overrides,
  };
}

const minutes = (from: Date, to: string) =>
  Math.round((new Date(to).getTime() - from.getTime()) / 60_000);

describe('newFlashcardSchedule', () => {
  it('starts at the top of the ladder with no memory state', () => {
    expect(newFlashcardSchedule()).toEqual({
      state: 'new',
      dueAt: null,
      stability: null,
      difficulty: null,
      scheduledDays: 0,
      learningSteps: 0,
      reps: 0,
      lapses: 0,
      lastReviewedAt: null,
    });
  });
});

describe('scheduleReview', () => {
  it('grades a new card through the learning steps and out to review', () => {
    const first = scheduleReview(card(), 3, NOW);
    expect(first.log.stateBefore).toBe('new');
    expect(first.log.stateAfter).toBe('learning');
    expect(first.card.state).toBe('learning');
    expect(first.card.reps).toBe(1);
    expect(first.card.lastReviewedAt).toBe(NOW.toISOString());
    expect(minutes(NOW, first.card.dueAt)).toBe(10);

    const secondAt = new Date(first.card.dueAt);
    const second = scheduleReview({ ...card(), ...first.card }, 3, secondAt);
    expect(second.card.state).toBe('review');
    expect(second.card.reps).toBe(2);
    expect(second.card.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(new Date(second.card.dueAt).getTime()).toBeGreaterThan(
      secondAt.getTime() + 24 * 60 * 60 * 1000
    );
  });

  it('orders the four grades by how long they push the card out', () => {
    const again = scheduleReview(card(), 1, NOW);
    const hard = scheduleReview(card(), 2, NOW);
    const good = scheduleReview(card(), 3, NOW);
    const easy = scheduleReview(card(), 4, NOW);

    expect(minutes(NOW, again.card.dueAt)).toBe(1);
    expect(minutes(NOW, hard.card.dueAt)).toBe(6);
    expect(minutes(NOW, good.card.dueAt)).toBe(10);
    // Easy skips the ladder entirely and schedules days ahead.
    expect(easy.card.state).toBe('review');
    expect(minutes(NOW, easy.card.dueAt)).toBeGreaterThan(24 * 60);
  });

  it('sends a review card that lapses back to relearning and counts the lapse', () => {
    const graduated = scheduleReview(card(), 4, NOW);
    const review: Flashcard = {
      ...card(),
      ...graduated.card,
      state: 'review',
      lapses: 0,
    };

    const reviewDue = review.dueAt ?? NOW.toISOString();
    const lapsedAt = new Date(new Date(reviewDue).getTime() - 24 * 60 * 60 * 1000);
    const lapsed = scheduleReview(review, 1, lapsedAt);
    expect(lapsed.log.stateBefore).toBe('review');
    expect(lapsed.card.state).toBe('relearning');
    expect(lapsed.card.lapses).toBe(1);
    expect(lapsed.card.reps).toBe(review.reps + 1);
  });

  it('is deterministic for the same card, grade and time', () => {
    const first = scheduleReview(card(), 3, NOW);
    const second = scheduleReview(card(), 3, NOW);
    expect(second).toEqual(first);
  });
});
