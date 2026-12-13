/**
 * What Sentry is allowed to receive (#2452).
 *
 * `docs/security.md` names the values the app never logs or leaks, and the log
 * stream has honoured that list; the error-tracking sink had no equivalent gate.
 * An unauthenticated caller could choose what was written to the processor — the
 * certificate verifier passed its raw input and the visitor's IP in `extra` — and
 * nothing failed when a later call site did the same.
 *
 * So the rule lives at the seam: every event from `sentry.server.config.ts` and
 * `sentry.edge.config.ts` passes through `scrubTelemetryEvent` before it leaves
 * the origin. A denylist of key roots rather than an allowlist of events, because
 * the failure being prevented is a *future* `captureMessage` that passes a member
 * field by mistake: it is filtered without anyone remembering to change it. The
 * cost of over-dropping is an empty field in one event; the cost of under-dropping
 * is a student's name at a third-party processor.
 *
 * This module imports no Sentry SDK so its behaviour is unit-testable in
 * isolation; the configs supply the types.
 */

/**
 * Key roots no telemetry may carry. Matching is done on the words a key is made
 * of (lower-cased, split on separators and camel humps) and a root covers its
 * suffixes, so `student` filters `student_name`/`studentName`, `ip` filters
 * `visitor.ip`, and `forwarded` filters `x-forwarded-for`. It is greedy on
 * purpose: `statusCode` goes too, because `code` is not a word this sink can
 * safely keep in any position.
 */
export const SENSITIVE_KEY_ROOTS = [
  'authorization',
  'code',
  'cookie',
  'email',
  'forwarded',
  'ip',
  'messages',
  'password',
  'phone',
  'secret',
  'student',
  'token',
] as const;

/**
 * An event larger than this cannot be inspected cheaply, and a caller-controlled
 * payload that big is not a report worth keeping. A realistic error event with a
 * stack trace is 5-15 KB, so this only catches a stuffed bag.
 */
export const MAX_EVENT_CHARS = 64 * 1024;

export const FILTERED = '[filtered]';

/** The shape both `beforeSend` callbacks hand over; structural, so no SDK import. */
export interface ScrubbableEvent {
  extra?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  user?: Record<string, unknown>;
  contexts?: Record<string, Record<string, unknown> | undefined>;
  breadcrumbs?: Array<{ data?: Record<string, unknown> } | undefined>;
  request?: {
    headers?: Record<string, unknown>;
    cookies?: unknown;
    query_string?: unknown;
    data?: unknown;
  };
}

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * The words a key is made of: `student_name`, `studentName` and `X-Forwarded-For`
 * all split into their parts, so a root matches a word rather than a lucky
 * substring (`decode` is not `code`).
 */
function keyTokens(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((token) => token.toLowerCase());
}

export function isSensitiveKey(key: string): boolean {
  const normalised = normaliseKey(key);
  const tokens = keyTokens(key);
  return SENSITIVE_KEY_ROOTS.some(
    (root) =>
      normalised.startsWith(root) ||
      tokens.some((token) => token === root || token.startsWith(root))
  );
}

/**
 * Replaces a sensitive key's value wherever it appears, keeping the key so a
 * reader can see that a field was dropped rather than that it was never sent.
 */
function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return FILTERED;
  if (Array.isArray(value)) return value.map((entry) => scrubValue(entry, depth + 1));
  if (value && typeof value === 'object') {
    const scrubbed: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      scrubbed[key] = isSensitiveKey(key) ? FILTERED : scrubValue(entry, depth + 1);
    }
    return scrubbed;
  }
  return value;
}

function scrubRecord(
  record: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  return record ? (scrubValue(record) as Record<string, unknown>) : record;
}

/**
 * `beforeSend` for both server runtimes. Returns `null` — Sentry's "do not send"
 * — for an event too large to have been inspected, and otherwise the same event
 * with every sensitive field replaced by `FILTERED`.
 */
export function scrubTelemetryEvent<T extends ScrubbableEvent>(event: T): T | null {
  const scrubbed: ScrubbableEvent = { ...event };

  scrubbed.extra = scrubRecord(event.extra);
  scrubbed.tags = scrubRecord(event.tags);
  scrubbed.user = scrubRecord(event.user);

  if (event.contexts) {
    const contexts: Record<string, Record<string, unknown> | undefined> = {};
    for (const [name, context] of Object.entries(event.contexts)) {
      contexts[name] = scrubRecord(context);
    }
    scrubbed.contexts = contexts;
  }

  if (event.breadcrumbs) {
    scrubbed.breadcrumbs = event.breadcrumbs.map((breadcrumb) =>
      breadcrumb ? { ...breadcrumb, data: scrubRecord(breadcrumb.data) } : breadcrumb
    );
  }

  if (event.request) {
    scrubbed.request = {
      ...event.request,
      headers: scrubRecord(event.request.headers),
      cookies: scrubValue(event.request.cookies),
      query_string: scrubValue(event.request.query_string),
      data: scrubValue(event.request.data),
    };
  }

  try {
    if (JSON.stringify(scrubbed).length > MAX_EVENT_CHARS) return null;
  } catch {
    // A value JSON cannot walk is a value this scrubber cannot prove clean.
    return null;
  }

  return scrubbed as T;
}
