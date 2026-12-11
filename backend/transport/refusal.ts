import { NO_STORE } from '@/backend/transport/cache-policy';
import { HTTP_REFUSAL_COPY } from '@/backend/transport/refusal-copy';
import type { HttpJsonResult } from '@/backend/transport/http-result';

/**
 * The refusal envelope (#2360).
 *
 * A request refused for want of an identity (401) or an entitlement (403) used
 * to be typed at every door: 97 refusal call sites across 38 files, two body
 * shapes and five spellings of one sentence. The transport's own 401 and 403
 * defaults were byte-identical, so a client could not tell "not signed in" from
 * "signed in but not allowed" by the body — only by the status code — and
 * nothing refused the next route that invented a third shape.
 *
 * So this module makes the whole decision: the status, the shape
 * `{ success: false, code, error }`, the sentence from `shared/copy/` (which
 * `check:copy` holds and no other file types), a stable machine `code`, and
 * `Cache-Control: no-store` — a refusal belongs to one request's identity, so
 * it is never cached. Which door refuses what stays the caller's; only the
 * answer is shared.
 *
 * `npm run check:refusals` fails a pull request that types an inline 401 or 403
 * body, or one of these sentences, anywhere else.
 */

/** What a refused request reads, whatever refused it. */
export interface RefusalBody {
  success: false;
  /** The stable machine code a client keys on, never the sentence. */
  code: string;
  error: string;
}

/** A refused response, ready to return from a controller. */
export type Refusal = HttpJsonResult & { body: RefusalBody };

export interface RefusalOptions {
  /**
   * The machine code, defaulting to the status's own (`unauthorized`,
   * `forbidden`, `rate_limited`). A route that means something narrower
   * passes its own — `session_expired` is what the push client redirects a
   * member to the sign-in page on.
   */
  code?: string;
  /** A sentence that says more than the default one, when the route has one. */
  error?: string;
  /**
   * Contract fields the caller's own result type carries beside `success`,
   * `code` and `error` — the follow button's `state`, for one. Those three
   * are always the module's, so they are written last and cannot be shadowed.
   */
  extra?: Record<string, unknown>;
}

/**
 * The one place a refusal body is built. `extra` spreads first so the
 * envelope's own three fields win over a caller's contract field.
 */
function refusal(
  status: number,
  code: string,
  error: string,
  extra?: Record<string, unknown>
): Refusal {
  return {
    status,
    body: { ...extra, success: false, code, error },
    headers: { ...NO_STORE },
  };
}

/**
 * The sentences a 403 can carry. `cross_origin` is the refusal a forged
 * request gets instead of the member's `forbidden`: the server answers it so a
 * same-origin client never meets it, and naming the origin is what tells an
 * operator from the log that the request did not come from the app at all.
 */
const FORBIDDEN_SENTENCES: Readonly<Record<string, string>> = {
  forbidden: HTTP_REFUSAL_COPY.forbidden,
  cross_origin: HTTP_REFUSAL_COPY.crossOrigin,
};

/** 401 — there is no identity behind this request, or no session left. */
export function unauthorized(options: RefusalOptions = {}): Refusal {
  return refusal(
    401,
    options.code ?? 'unauthorized',
    options.error ?? HTTP_REFUSAL_COPY.unauthorized,
    options.extra
  );
}

/** 403 — there is an identity, and it is not allowed to do this. */
export function forbidden(options: RefusalOptions = {}): Refusal {
  const code = options.code ?? 'forbidden';
  return refusal(
    403,
    code,
    options.error ?? FORBIDDEN_SENTENCES[code] ?? HTTP_REFUSAL_COPY.forbidden,
    options.extra
  );
}

/**
 * 429 — the ceiling refused, not the identity: the body is the same envelope
 * so a client reads one shape, and the sentence is the route's own because
 * each ceiling words what the member should do next.
 */
export function rateLimited(message: string): Refusal {
  return refusal(429, 'rate_limited', message);
}
