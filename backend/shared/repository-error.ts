import * as Sentry from '@sentry/nextjs';
import { logger } from '@/backend/shared/logger';

/**
 * The one failure a PostgREST repository raises when a query fails. `operation`
 * names the repository call so the controller mapping — and the error tracking
 * that receives the thrown error — can report what failed, and `cause` keeps the
 * underlying PostgREST/driver error for diagnosis.
 *
 * A read returns `null` (no row) or an empty array (no rows); it never returns
 * `null` to mean "the database is broken". A failure always crosses this seam as
 * a `RepositoryError`.
 */
export class RepositoryError extends Error {
  constructor(
    readonly operation: string,
    readonly cause: unknown
  ) {
    super(`Repository operation failed: ${operation}`, { cause });
    this.name = 'RepositoryError';
  }
}

function describeCause(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'object' && cause !== null && 'message' in cause) {
    return String((cause as { message: unknown }).message);
  }
  return String(cause);
}

/**
 * Logs the underlying database error once, at the repository seam, reports it to
 * error tracking with the query context, and returns the typed failure to throw.
 * Controllers map the returned error; they only log unexpected errors.
 */
export function repositoryFailure(operation: string, cause: unknown): RepositoryError {
  const error = new RepositoryError(operation, cause);
  logger.error(`Repository operation failed: ${operation}`, {
    operation,
    cause: describeCause(cause),
  });
  Sentry.captureException(error, { extra: { operation } });
  return error;
}

/** Whether a thrown value is the shared repository failure. */
export function isRepositoryError(value: unknown): value is RepositoryError {
  return value instanceof RepositoryError;
}

/**
 * Wraps every method of a repository object so any throw crosses the seam as a
 * `RepositoryError`. A data-access failure must be distinguishable from a
 * domain rejection: the transport maps the former to 5xx (retryable) and the
 * latter to 4xx, so a transient DB error never becomes a permanent Offline
 * Sync failure (ADR-0029). A throw that is already a `RepositoryError` passes
 * through untouched.
 */
export function guardRepositoryMethods<T extends object>(repository: T): T {
  const wrapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(repository)) {
    if (typeof value !== 'function') {
      wrapped[key] = value;
      continue;
    }
    wrapped[key] = async (...args: unknown[]) => {
      try {
        // `await` so an async rejection (the common case) is caught too, not
        // just a synchronous throw.
        return await (value as (...callArgs: unknown[]) => unknown)(...args);
      } catch (error) {
        if (isRepositoryError(error)) throw error;
        throw repositoryFailure(key, error);
      }
    };
  }
  return wrapped as T;
}

// PostgREST returns this code when `.single()` matched no row: that is a genuine
// absence, not a failure, so callers keep returning `null`.
const POSTGREST_NO_ROWS = 'PGRST116';

// PostgREST refuses a range that begins past the last row with 416 and this
// code. That answer is "this page holds no rows", not "the read failed", so a
// paged read can turn it into an empty page instead of a 500. The sentence is
// the fallback for a 416 whose body did not carry a code.
const POSTGREST_RANGE_NOT_SATISFIABLE = 'PGRST103';
const RANGE_NOT_SATISFIABLE_MESSAGE = 'Requested range not satisfiable';

function hasCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

export function isNotFoundError(error: unknown): boolean {
  return hasCode(error, POSTGREST_NO_ROWS);
}

/** A unique index refused the write: the row this caller wants already exists. */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof RepositoryError && hasCode(error.cause, '23505');
}

/**
 * The per-member concurrency trigger refused an insert (#2007). It is a
 * domain refusal, not a broken database, so the start service maps it to the
 * sentence the composer already owns instead of a 500.
 */
export function isTurnCapViolation(error: unknown): boolean {
  return error instanceof RepositoryError && hasCode(error.cause, '53402');
}

export function isRangeNotSatisfiableError(error: unknown): boolean {
  return (
    hasCode(error, POSTGREST_RANGE_NOT_SATISFIABLE) ||
    describeCause(error).includes(RANGE_NOT_SATISFIABLE_MESSAGE)
  );
}
