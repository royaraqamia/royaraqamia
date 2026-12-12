import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrefetchHandle } from '@/frontend/state/cached-read';

const { warmAccountUsage } = vi.hoisted(() => ({ warmAccountUsage: vi.fn() }));

vi.mock('@/frontend/state/plans/warm-account-usage', () => ({ warmAccountUsage }));

import {
  cancelDestinationWarms,
  resetDestinationWarms,
  warmDestination,
} from '../warm-destination';

const aborts: Array<ReturnType<typeof vi.fn>> = [];

function handle(): PrefetchHandle {
  const abort = vi.fn();
  aborts.push(abort);
  return { abort, settled: new Promise<void>(() => undefined) };
}

beforeEach(() => {
  resetDestinationWarms();
  aborts.length = 0;
  warmAccountUsage.mockReset();
  warmAccountUsage.mockImplementation(() => Promise.resolve(handle()));
});

afterEach(() => {
  delete (navigator as Navigator & { connection?: unknown }).connection;
});

describe('warmDestination (#2400)', () => {
  it('starts the account read for a signed-in member', async () => {
    warmDestination('/account', 'member-1');

    await vi.waitFor(() => expect(warmAccountUsage).toHaveBeenCalledWith('member-1'));
  });

  it('starts nothing for a guest', async () => {
    warmDestination('/account', null);

    await Promise.resolve();
    expect(warmAccountUsage).not.toHaveBeenCalled();
  });

  it('starts nothing on a connection that asked for no extra bytes', async () => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });

    warmDestination('/account', 'member-1');

    await Promise.resolve();
    expect(warmAccountUsage).not.toHaveBeenCalled();
  });

  it('warms one destination once, however many gestures reach for it', async () => {
    warmDestination('/account', 'member-1');
    warmDestination('/account', 'member-1');
    warmDestination('/account', 'member-1');

    await vi.waitFor(() => expect(warmAccountUsage).toHaveBeenCalledTimes(1));
  });

  it('aborts the previous destination when the member reaches for another', async () => {
    warmDestination('/account', 'member-1');
    await vi.waitFor(() => expect(warmAccountUsage).toHaveBeenCalledTimes(1));

    warmDestination('/chats', 'member-1');

    expect(aborts[0]).toHaveBeenCalledTimes(1);
  });

  it('keeps the destination the member opened and aborts the rest', async () => {
    warmDestination('/account', 'member-1');
    await vi.waitFor(() => expect(warmAccountUsage).toHaveBeenCalledTimes(1));

    cancelDestinationWarms('/account');
    expect(aborts[0]).not.toHaveBeenCalled();

    cancelDestinationWarms();
    expect(aborts[0]).toHaveBeenCalledTimes(1);
  });
});
