import { describe, it, expect, vi, beforeEach } from 'vitest';

import { createRateLimiter, RateLimiterService } from '@/backend/clients/rate-limiter';

function makeLimiter() {
  return createRateLimiter();
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('RateLimiterService (in-memory fallback)', () => {
  it('allows requests under the limit', async () => {
    const limiter = makeLimiter();
    const result = await limiter.checkRateLimit('test-key', 5, 60_000);
    expect(result).toBe(true);
  });

  it('blocks requests that exceed the limit', async () => {
    const limiter = makeLimiter();
    for (let i = 0; i < 3; i++) {
      await limiter.checkRateLimit('exceed-key', 3, 60_000);
    }
    const result = await limiter.checkRateLimit('exceed-key', 3, 60_000);
    expect(result).toBe(false);
  });

  it('resets after the window expires', async () => {
    vi.useFakeTimers();
    const limiter = makeLimiter();

    for (let i = 0; i < 2; i++) {
      await limiter.checkRateLimit('reset-key', 2, 60_000);
    }

    let result = await limiter.checkRateLimit('reset-key', 2, 60_000);
    expect(result).toBe(false);

    vi.advanceTimersByTime(60_001);

    result = await limiter.checkRateLimit('reset-key', 2, 60_000);
    expect(result).toBe(true);

    vi.useRealTimers();
  });

  it('tracks different keys independently', async () => {
    const limiter = makeLimiter();

    for (let i = 0; i < 5; i++) {
      await limiter.checkRateLimit('key-a', 5, 60_000);
    }

    const resultA = await limiter.checkRateLimit('key-a', 5, 60_000);
    expect(resultA).toBe(false);

    const resultB = await limiter.checkRateLimit('key-b', 5, 60_000);
    expect(resultB).toBe(true);
  });

  it('caches one limiter per policy, not per identifier', async () => {
    const limiter = makeLimiter() as unknown as {
      limiters: Map<string, unknown>;
      checkRateLimit: RateLimiterService['checkRateLimit'];
    };

    for (let i = 0; i < 50; i++) {
      await limiter.checkRateLimit(`ip-${i}`, 5, 60_000);
    }

    expect(limiter.limiters.size).toBe(1);

    await limiter.checkRateLimit('same-policy-other-window', 5, 30_000);
    expect(limiter.limiters.size).toBe(2);
  });

  it('refuses when Redis is configured, the store errors, and failClosed is omitted', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Redis unreachable')));

    const limiter = createRateLimiter({
      redisUrl: 'https://test.upstash.io',
      redisToken: 'test-token',
    });
    const result = await limiter.checkRateLimit('redis-key', 5, 60_000);
    expect(result).toBe(false);
  });

  it('fails closed (denies) when requested and the backing store errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Redis unreachable')));

    const limiter = createRateLimiter({
      redisUrl: 'https://test.upstash.io',
      redisToken: 'test-token',
    });
    const result = await limiter.checkRateLimit('redis-key', 5, 60_000, { failClosed: true });
    expect(result).toBe(false);
  });

  it('fails open only when failClosed is explicitly false and the backing store errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Redis unreachable')));

    const limiter = createRateLimiter({
      redisUrl: 'https://test.upstash.io',
      redisToken: 'test-token',
    });
    const result = await limiter.checkRateLimit('redis-key', 5, 60_000, { failClosed: false });
    expect(result).toBe(true);
  });

  it('reports how long a refused caller has to wait, and nothing on an allowed one', async () => {
    const limiter = makeLimiter();

    const allowed = await limiter.getRateLimitDecision('decision-key', 2, 60_000);
    expect(allowed).toEqual({ allowed: true, retryAfterMs: 0 });

    await limiter.getRateLimitDecision('decision-key', 2, 60_000);
    const refused = await limiter.getRateLimitDecision('decision-key', 2, 60_000);

    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(60_000);
  });

  it('fails closed with the whole window as the wait when the store errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Redis unreachable')));
    const limiter = createRateLimiter({
      redisUrl: 'https://test.upstash.io',
      redisToken: 'test-token',
    });

    const decision = await limiter.getRateLimitDecision('redis-key', 5, 60_000, {
      failClosed: true,
    });

    expect(decision).toEqual({ allowed: false, retryAfterMs: 60_000 });
  });

  it('fails closed on an omitted option for decisions and remaining counts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Redis unreachable')));
    const limiter = createRateLimiter({
      redisUrl: 'https://test.upstash.io',
      redisToken: 'test-token',
    });

    expect(await limiter.getRateLimitDecision('redis-key', 5, 60_000)).toEqual({
      allowed: false,
      retryAfterMs: 60_000,
    });
    expect(await limiter.getRateLimitRemaining('redis-key', 5, 60_000)).toBe(0);
    expect(
      await limiter.getRateLimitDecision('redis-key', 5, 60_000, { failClosed: false })
    ).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(await limiter.getRateLimitRemaining('redis-key', 5, 60_000, { failClosed: false })).toBe(
      5
    );
  });

  it('returns remaining count decreasing as requests are made', async () => {
    const limiter = makeLimiter();

    const rem1 = await limiter.getRateLimitRemaining('remaining-key', 5, 60_000);
    expect(rem1).toBe(4);

    const rem2 = await limiter.getRateLimitRemaining('remaining-key', 5, 60_000);
    expect(rem2).toBe(3);

    await limiter.getRateLimitRemaining('remaining-key', 5, 60_000);
    await limiter.getRateLimitRemaining('remaining-key', 5, 60_000);

    const rem5 = await limiter.getRateLimitRemaining('remaining-key', 5, 60_000);
    expect(rem5).toBe(0);
  });

  it('RateLimiterService constructor is directly usable', async () => {
    const limiter = new RateLimiterService({});
    const result = await limiter.checkRateLimit('ctor-key', 5, 60_000);
    expect(result).toBe(true);
  });
});
