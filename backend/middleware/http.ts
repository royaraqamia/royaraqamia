import { checkRateLimit } from '@/backend/config/rate-limiter';
import type { HttpJsonResult, HttpResult } from '@/backend/transport/http-result';
import { forbidden, rateLimited, unauthorized } from '@/backend/transport/refusal';
import { getErrorMessage, AppError } from '@/backend/shared/errors';

interface RateLimitConfig {
  key: string;
  limit: number;
  windowMs: number;
  message: string;
  /**
   * Deny on a limiter outage instead of allowing through. Required so a caller
   * cannot add a throttle that silently fails open; every policy sets it, and
   * the ones guarding auth or brute-force paths set it to true.
   */
  failClosed: boolean;
}

export async function checkRateLimitApi(config: RateLimitConfig): Promise<HttpResult | null> {
  const allowed = await checkRateLimit(config.key, config.limit, config.windowMs, {
    failClosed: config.failClosed,
  });
  if (!allowed) {
    return rateLimited(config.message);
  }
  return null;
}

export function errorResult(error: unknown, status?: number): HttpJsonResult {
  const message = getErrorMessage(error);
  if (status === undefined && error instanceof AppError) {
    status = error.statusCode;
  }
  const code = error instanceof AppError ? error.code : undefined;
  const resolved = status ?? 500;
  // A 401 or 403 is a refusal, and a refusal answers in the one envelope the
  // transport owns (#2360) — same shape, same code, same cache posture as
  // every door's own refusal. Any other status keeps its message-only body.
  if (resolved === 401) return unauthorized({ code, error: message });
  if (resolved === 403) return forbidden({ code, error: message });
  // A plan refusal carries a code so the client can pick the right remedy
  // (sign in, upgrade, delete something) instead of matching Arabic copy.
  const body = code ? { error: message, code } : { error: message };
  return { status: resolved, body };
}

/**
 * A plan refusal in the shape the public forms answer with (`success: false`
 * plus a code), or null when the error is something else and the caller's own
 * mapping should decide.
 */
export function planRefusalResult(error: unknown): HttpJsonResult | null {
  if (!(error instanceof AppError)) return null;
  const message = getErrorMessage(error);
  if (error.statusCode === 401) return unauthorized({ code: error.code, error: message });
  if (error.statusCode === 403) return forbidden({ code: error.code, error: message });
  return {
    status: error.statusCode,
    body: {
      success: false,
      error: message,
      ...(error.code ? { code: error.code } : {}),
    },
  };
}

/**
 * `messageError` with one exception: an `AppError` keeps its own status and
 * code. A handler that answers validation failures with 400 must still answer
 * 402 for a plan refusal — otherwise the Offline Sync queue reads it as a server
 * fault and retries a spend that can never succeed.
 */
export function errorResultAt(status: number, fallback: string) {
  return (error: unknown): HttpJsonResult => {
    if (error instanceof AppError) {
      return {
        status: error.statusCode,
        body: {
          error: getErrorMessage(error),
          ...(error.code ? { code: error.code } : {}),
        },
      };
    }
    return { status, body: { error: error instanceof Error ? error.message : fallback } };
  };
}
