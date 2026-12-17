import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

export interface RateLimiterConfig {
  redisUrl?: string;
  redisToken?: string;
}

export interface RateLimiterOptions {
  /**
   * The limiter fails closed by default: when the backing store errors (e.g.
   * Redis unreachable), the request is refused instead of allowed through, so an
   * outage never silently removes a brute-force or abuse ceiling. Only an
   * explicit `false` opts out, and only for a deliberate non-security delivery
   * throttle where letting the notification through on an outage is the cheaper
   * failure.
   */
  failClosed?: boolean;
}

/**
 * The rate-limit seam a service depends on. The composition root supplies a
 * checker that is fail-closed on a store outage; the service only asks whether
 * the request fits its policy, so it cannot forget to pass the option.
 */
export interface RateLimitCheck {
  (key: string, limit: number, windowMs: number): Promise<boolean>;
}

export interface RateLimitDecision {
  allowed: boolean;
  /**
   * Milliseconds until the caller may try again. `0` when the call was allowed,
   * and also when a limiter outage fails open: there is no window to wait out.
   */
  retryAfterMs: number;
}

export interface RateLimiter {
  checkRateLimit(
    key: string,
    limit: number,
    windowMs: number,
    options?: RateLimiterOptions
  ): Promise<boolean>;
  getRateLimitRemaining(
    key: string,
    limit: number,
    windowMs: number,
    options?: RateLimiterOptions
  ): Promise<number>;
  /**
   * The refusal plus the wait it implies, for a caller that has to tell the
   * client what to do next (`Retry-After`) instead of only that it said no.
   */
  getRateLimitDecision(
    key: string,
    limit: number,
    windowMs: number,
    options?: RateLimiterOptions
  ): Promise<RateLimitDecision>;
}

export class RateLimiterService implements RateLimiter {
  private redis: Redis | null | undefined;
  private readonly limiters = new Map<string, Ratelimit>();

  constructor(private readonly config: RateLimiterConfig) {}

  private getRedis(): Redis | null {
    if (this.redis === undefined) {
      this.redis =
        this.config.redisUrl && this.config.redisToken
          ? new Redis({
              url: this.config.redisUrl,
              token: this.config.redisToken,
            })
          : null;
    }
    return this.redis;
  }

  /**
   * One limiter per policy (`limit` + `window`), never per identifier. The
   * caller passes the identifier to `.limit()`, so this cache stays bounded by
   * the small, fixed set of policies instead of growing with every unique IP —
   * a per-key cache leaks a limiter object per caller under a distributed flood.
   */
  private getLimiter(limit: number, windowMs: number): Ratelimit {
    const policyKey = `${limit}:${windowMs}`;
    const existing = this.limiters.get(policyKey);
    if (existing) return existing;

    const redisClient = this.getRedis();
    let limiter: Ratelimit;
    if (redisClient) {
      limiter = new Ratelimit({
        redis: redisClient,
        limiter: Ratelimit.slidingWindow(limit, `${windowMs} ms`),
        analytics: true,
        prefix: `ratelimit:${policyKey}`,
      });
    } else {
      const memoryStore = new Map<string, { count: number; resetAt: number }>();
      limiter = {
        limit: async (identifier: string) => {
          const now = Date.now();
          const record = memoryStore.get(identifier);
          if (!record || now > record.resetAt) {
            memoryStore.set(identifier, { count: 1, resetAt: now + windowMs });
            return { success: true, limit, remaining: limit - 1, reset: now + windowMs };
          }
          if (record.count >= limit) {
            return { success: false, limit, remaining: 0, reset: record.resetAt };
          }
          record.count++;
          return { success: true, limit, remaining: limit - record.count, reset: record.resetAt };
        },
      } as Ratelimit;
    }

    this.limiters.set(policyKey, limiter);
    return limiter;
  }

  async checkRateLimit(
    key: string,
    limit: number,
    windowMs: number,
    options: RateLimiterOptions = {}
  ): Promise<boolean> {
    try {
      const limiter = this.getLimiter(limit, windowMs);
      const { success } = await limiter.limit(key);
      return success;
    } catch {
      return options.failClosed === false;
    }
  }

  async getRateLimitDecision(
    key: string,
    limit: number,
    windowMs: number,
    options: RateLimiterOptions = {}
  ): Promise<RateLimitDecision> {
    try {
      const limiter = this.getLimiter(limit, windowMs);
      const { success, reset } = await limiter.limit(key);
      return { allowed: success, retryAfterMs: success ? 0 : Math.max(0, reset - Date.now()) };
    } catch {
      return options.failClosed === false
        ? { allowed: true, retryAfterMs: 0 }
        : { allowed: false, retryAfterMs: windowMs };
    }
  }

  async getRateLimitRemaining(
    key: string,
    limit: number,
    windowMs: number,
    options: RateLimiterOptions = {}
  ): Promise<number> {
    try {
      const limiter = this.getLimiter(limit, windowMs);
      const { remaining } = await limiter.limit(key);
      return remaining;
    } catch {
      return options.failClosed === false ? limit : 0;
    }
  }
}

export function createRateLimiter(config: RateLimiterConfig = {}): RateLimiter {
  return new RateLimiterService(config);
}
