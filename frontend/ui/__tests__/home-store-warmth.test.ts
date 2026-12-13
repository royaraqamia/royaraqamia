import { describe, expect, it, vi } from 'vitest';

import { createStoreWarmth } from '../home/home-store-warmth';

/**
 * The door opens the selected tab's Local Store while its chunk is still
 * arriving (#1639, ADR-0275): ten launches put 869 ms of the after-commit span
 * in that open, against 384 ms for the chunk.
 */
describe('the selected tab’s store warm', () => {
  const identity = 'user:member-1';

  it('opens the selected tab once, however many times the door renders', () => {
    const open = vi.fn(async () => undefined);
    const warmth = createStoreWarmth({ '/habitflow': open });

    warmth.warm('/habitflow', identity);
    warmth.warm('/habitflow', identity);
    warmth.warm('/habitflow', identity);

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(identity);
  });

  it('warms again for another identity: a sign-in is another database', () => {
    const open = vi.fn(async () => undefined);
    const warmth = createStoreWarmth({ '/habitflow': open });

    warmth.warm('/habitflow', 'guest');
    warmth.warm('/habitflow', identity);

    expect(open).toHaveBeenCalledTimes(2);
  });

  it('does nothing for a tab with no Local Store', () => {
    const warmth = createStoreWarmth({});

    expect(() => warmth.warm('/news', identity)).not.toThrow();
  });

  it('swallows a warm that fails, because the surface opens it again', async () => {
    const warmth = createStoreWarmth({
      '/notes': async () => {
        throw new Error('no indexedDB');
      },
    });

    expect(() => warmth.warm('/notes', identity)).not.toThrow();
    await Promise.resolve();
  });
});
