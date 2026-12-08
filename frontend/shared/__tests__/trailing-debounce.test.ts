import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { trailingDebounce } from '@/frontend/shared/trailing-debounce';

describe('trailingDebounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('folds a burst into one run at the end of the window', () => {
    const run = vi.fn();
    const task = trailingDebounce(run, 200);

    for (let hint = 0; hint < 10; hint += 1) {
      task.schedule();
      vi.advanceTimersByTime(5);
    }
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs again for a hint after a quiet window', () => {
    const run = vi.fn();
    const task = trailingDebounce(run, 200);

    task.schedule();
    vi.advanceTimersByTime(200);
    task.schedule();
    vi.advanceTimersByTime(200);

    expect(run).toHaveBeenCalledTimes(2);
  });

  it('reads the first hint at once when the caller is pinned, then coalesces the rest', () => {
    const run = vi.fn();
    const task = trailingDebounce(run, 200, { leading: () => true });

    task.schedule();
    expect(run).toHaveBeenCalledTimes(1);

    task.schedule();
    task.schedule();
    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('does not run at the window end when the leading read was the only hint', () => {
    const run = vi.fn();
    const task = trailingDebounce(run, 200, { leading: () => true });

    task.schedule();
    vi.advanceTimersByTime(1_000);

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('drops a pending run when cancelled', () => {
    const run = vi.fn();
    const task = trailingDebounce(run, 200);

    task.schedule();
    task.cancel();
    vi.advanceTimersByTime(1_000);

    expect(run).not.toHaveBeenCalled();
  });
});
