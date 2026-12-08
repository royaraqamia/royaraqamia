import { describe, it, expect, vi } from 'vitest';

import type { HomeServiceKey } from '@/shared/contracts/home-services-catalog';

import { createHomeWarmth } from '../home-warmth';

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function warmth(overrides: Partial<Parameters<typeof createHomeWarmth>[0]> = {}) {
  const load = vi.fn<(key: HomeServiceKey) => Promise<unknown>>(async () => undefined);
  const settle = vi.fn();
  const instance = createHomeWarmth({
    load,
    affordable: () => true,
    settle,
    hidden: () => false,
    ...overrides,
  });
  return { instance, load, settle };
}

describe('createHomeWarmth', () => {
  it('loads the given tabs in order and settles after the last one', async () => {
    const first = deferred();
    const order: string[] = [];
    const load = vi.fn(async (key: HomeServiceKey) => {
      order.push(`start:${key}`);
      if (key === '/quran') await first.promise;
      order.push(`end:${key}`);
      return undefined;
    });
    const settle = vi.fn();
    const instance = createHomeWarmth({
      load,
      affordable: () => true,
      settle,
      hidden: () => false,
    });

    instance.warmTabs(['/quran', '/athkar']);
    await flush();

    // One chunk at a time: the second import waits for the first to parse.
    expect(order).toEqual(['start:/quran']);
    expect(settle).not.toHaveBeenCalled();

    first.resolve();
    await flush();

    expect(order).toEqual(['start:/quran', 'end:/quran', 'start:/athkar', 'end:/athkar']);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('asks for a chunk once, however many paths reach for it', async () => {
    const { instance, load } = warmth();

    instance.warmTab('/quran');
    instance.warmTab('/quran');
    instance.warmTabs(['/quran', '/athkar']);
    await flush();

    expect(load.mock.calls.map(([key]) => key)).toEqual(['/quran', '/athkar']);
  });

  it('settles without loading anything when there is nothing to warm', async () => {
    const { instance, load, settle } = warmth();

    instance.warmTabs([]);
    await flush();

    expect(load).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('leaves a metered connection alone and still frees the idle budget', async () => {
    const { instance, load, settle } = warmth({ affordable: () => false });

    instance.warmTab('/quran');
    instance.warmTabs(['/quran', '/athkar']);
    await flush();

    expect(load).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('does not prepare a tab for a document nobody is looking at', async () => {
    const { instance, load, settle } = warmth({ hidden: () => true });

    instance.warmTabs(['/quran', '/athkar']);
    await flush();

    expect(load).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('drops a chunk that fails and keeps the queue moving', async () => {
    const load = vi.fn(async (key: HomeServiceKey) => {
      if (key === '/quran') throw new Error('offline');
      return undefined;
    });
    const settle = vi.fn();
    const instance = createHomeWarmth({
      load,
      affordable: () => true,
      settle,
      hidden: () => false,
    });

    instance.warmTabs(['/quran', '/athkar']);
    await flush();

    expect(load).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenCalledTimes(1);
  });
});
