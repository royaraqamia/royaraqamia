import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { isRepositoryError } from '@/backend/shared/repository-error';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { forbidden as forbiddenResult, unauthorized } from '@/backend/transport/refusal';

/**
 * The authenticated-request seam.
 *
 * One module owns the shape every authenticated controller repeats: obtain an
 * identity, answer 401 when there is none, run the handler, and turn a thrown
 * error into a response. What varies per product — which credential is read and
 * how domain errors map to statuses — is an adapter (`session-handler.ts`,
 * `bearer-handler.ts`) and a policy, not a copy of the try/catch.
 *
 * This module deliberately imports no guard: adapters supply the identity.
 */

export interface HandlerPolicy {
  /** Response when no identity is established. Defaults to a 401 body. */
  whenUnauthenticated?: () => HttpResult;
  /** Response when an identity exists but is not allowed. Defaults to a 403 body. */
  whenForbidden?: () => HttpResult;
  /** Map a thrown error to a response. `null` falls through to the failure body. */
  mapError?: (error: unknown) => HttpResult | null;
  /** Body returned for an unexpected failure. */
  whenFailed?: unknown;
}

/**
 * Why an adapter rejected a request. Adapters return one of these instead of
 * throwing a bare `Error('UNAUTHORIZED' | 'FORBIDDEN')`, so a policy maps
 * unauthenticated to 401 and forbidden to 403 without string-matching a message.
 */
export type AuthFailure = { readonly kind: 'unauthenticated' } | { readonly kind: 'forbidden' };

export function unauthenticated(): AuthFailure {
  return { kind: 'unauthenticated' };
}

export function forbidden(): AuthFailure {
  return { kind: 'forbidden' };
}

function isAuthFailure(value: unknown): value is AuthFailure {
  if (value === null || typeof value !== 'object') return false;
  const kind = (value as { kind?: unknown }).kind;
  return kind === 'unauthenticated' || kind === 'forbidden';
}

export interface SessionIdentity {
  userId: string;
  userEmail: string;
  supabase: SupabaseClient<Database>;
}

export interface BearerIdentity {
  userId: string;
  userEmail: string;
}

const FAILED_BODY = { success: false, error: HTTP_FAILURE_COPY.unexpected };

/**
 * The failure mapping an authenticated handler owns, without the identity half.
 *
 * A controller whose guard moved to the route seam (#2470) still maps the
 * errors its own work raises — a plan refusal is a `402` with the controller's
 * sentence, not the seam's generic `500`. This is the same catch the seam runs
 * around a handler, exported so the controller and the seam cannot disagree.
 */
export async function mapHandlerError<Result>(
  run: () => Promise<Result>,
  policy: HandlerPolicy = {}
): Promise<Result | HttpResult> {
  try {
    return await run();
  } catch (error) {
    // A data-access failure is infrastructure, not the client's fault: answer
    // 5xx so an Offline Sync replay backs off and retries rather than being
    // marked a permanent failure (ADR-0029).
    if (isRepositoryError(error)) {
      return jsonResult(500, policy.whenFailed ?? FAILED_BODY);
    }
    Sentry.captureException(error);
    return policy.mapError?.(error) ?? jsonResult(500, policy.whenFailed ?? FAILED_BODY);
  }
}

/**
 * An authenticated response belongs to one signed-in identity, so it must not
 * survive in Cache Storage for the next one. `no-store` wins over any cache
 * header a handler tried to set: the seam owns this property, not the caller.
 */
function accountScoped(result: HttpResult): HttpResult {
  if ('redirect' in result) return result;
  return { ...result, headers: { ...result.headers, ...NO_STORE } };
}

export async function handleAuthenticated<Identity>(
  authenticate: () => Promise<Identity | AuthFailure | null>,
  run: (identity: Identity) => Promise<HttpResult>,
  policy: HandlerPolicy = {}
): Promise<HttpResult> {
  let raw: unknown;
  try {
    raw = await authenticate();
  } catch (error) {
    Sentry.captureException(error);
    return accountScoped(jsonResult(500, policy.whenFailed ?? FAILED_BODY));
  }

  if (raw === null || raw === undefined) {
    return accountScoped(policy.whenUnauthenticated?.() ?? unauthorized());
  }

  if (isAuthFailure(raw)) {
    if (raw.kind === 'forbidden') {
      return accountScoped(policy.whenForbidden?.() ?? forbiddenResult());
    }
    return accountScoped(policy.whenUnauthenticated?.() ?? unauthorized());
  }

  return accountScoped(await mapHandlerError(() => run(raw as Identity), policy));
}

/**
 * Map any thrown error to `status`, using its message and falling back to
 * `fallback` for non-errors.
 */
export function messageError(status: number, fallback: string, key: 'error' | 'message' = 'error') {
  return (error: unknown): HttpResult =>
    jsonResult(status, { [key]: error instanceof Error ? error.message : fallback });
}
