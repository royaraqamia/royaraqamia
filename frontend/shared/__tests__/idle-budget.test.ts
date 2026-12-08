import { afterEach, describe, expect, it, vi } from 'vitest';

import { createIdleBudget } from '../idle-budget';

describe('createIdleBudget', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves a waiter that arrives before the mark', async () => {
    const budget = createIdleBudget();
    let settled = false;

    const waiting = budget.whenSettled().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    budget.markSettled();
    await waiting;
    expect(settled).toBe(true);
  });

  it('resolves a waiter that arrives after the mark', async () => {
    const budget = createIdleBudget();
    budget.markSettled();

    await expect(budget.whenSettled()).resolves.toBeUndefined();
  });

  it('resolves at the timeout when the page never marks', async () => {
    vi.useFakeTimers();
    const budget = createIdleBudget();
    let settled = false;

    void budget.whenSettled(1_000).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
  });

  it('stops the last waiter’s timer once the mark lands', async () => {
    vi.useFakeTimers();
    const budget = createIdleBudget();
    const waited = budget.whenSettled(1_000);

    budget.markSettled();
    await waited;

    // A second mark is a no-op, not a second resolution path.
    expect(() => budget.markSettled()).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });
});
