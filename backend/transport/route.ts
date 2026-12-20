import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';

import {
  checkRateLimit,
  getRateLimitDecision,
  type RateLimitPolicy,
} from '@/backend/config/rate-limiter';
import type { Database } from '@/backend/models/database.types';
import { withAdminUser } from '@/backend/transport/admin-handler';
import type {
  BearerIdentity,
  HandlerPolicy,
  SessionIdentity,
} from '@/backend/transport/authenticated-handler';
import { withBearerUser } from '@/backend/transport/bearer-handler';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { getClientIp } from '@/backend/transport/http';
import { jsonResult, toNextResponse, type HttpResult } from '@/backend/transport/http-result';
import {
  JsonBodyTooLargeError,
  JSON_BODY_MAX_BYTES,
  readJsonWithin,
} from '@/backend/transport/json-body';
import { MultipartTooLargeError, readMultipartWithin } from '@/backend/transport/multipart';
import { rateLimited } from '@/backend/transport/refusal';
import {
  withAuthenticatedStream,
  withAuthenticatedUser,
} from '@/backend/transport/session-handler';
import { withSessionOrBearerUser } from '@/backend/transport/session-or-bearer-handler';
import { withTokenCredential } from '@/backend/transport/token-handler';

/**
 * The route descriptor (#2470).
 *
 * A route used to state its policy in `security/api-surface.json` and beside it
 * in code, and the gate could only verify claims: the guard was imported and
 * called somewhere on the path, the limiter was reachable, the handler did not
 * read a body the row called `none`. Two facts were outside its reach — an
 * injected `checkRateLimit` four modules down (#2452), and a credential the
 * guard vocabulary did not name. A manifest cannot make a ceiling run first.
 *
 * `defineRoute` installs the policy at the one seam every route goes through:
 *
 *   - `who` runs the credential door *before* the handler; a route cannot be
 *     written without one.
 *   - `limiter` runs `checkRateLimit` *before* the body is read and the work
 *     starts, so the ordering defect is unrepresentable.
 *   - `body` reads through `readJsonWithin`/`readMultipartWithin` with a byte
 *     ceiling, and answers `413` before the buffer is resident.
 *   - `telemetry` hands the handler a closed report (`{ kind, scope? }`); the
 *     seam is the only caller of `captureMessage` and there is no `extra` bag
 *     to reach.
 *
 * `security/api-surface.json` is rendered from these facts (`npm run
 * check:public-surface`), so the row and the code cannot disagree.
 *
 * `defineStreamRoute` is the same door for a handler that writes a `Response`
 * itself (an event stream): the credential, ceiling and body stages run first,
 * then `withAuthenticatedStream` hands the handler the resolved identity.
 */

export type RouteWho = 'public' | 'member' | 'admin' | 'token';
export type RouteLimiter = 'none' | 'ip' | 'subject' | 'ip+code';
export type RouteBody = 'none' | 'json' | 'multipart';
export type RouteTelemetry = 'none' | 'outcome';

/** The four facts the manifest records, as a literal the gate can read. */
export interface RouteFacts {
  who: RouteWho;
  limiter: RouteLimiter;
  body: RouteBody;
  telemetry: RouteTelemetry;
}

/** The body type the handler receives for a declared body kind. */
export type BodyOf<B extends RouteBody> = B extends 'json'
  ? unknown
  : B extends 'multipart'
    ? FormData
    : undefined;

/** A closed outcome: a low-cardinality `kind`, and at most a closed `scope`. */
export interface RouteOutcome {
  kind: string;
  scope?: string;
}

export interface RouteIdentity {
  userId: string;
  userEmail: string;
  supabase?: SupabaseClient<Database>;
}

/**
 * A door that requires a credential hands the handler one; `public` may still
 * resolve one itself (the community feed's optional session), so it is nullable
 * there only. The member door's shape follows `door`, so a session route's
 * handler receives the scoped client without a cast.
 */
export type DoorKind = 'session' | 'bearer' | 'either';

export type RouteIdentityOf<
  F extends RouteFacts,
  D extends DoorKind = 'session',
> = F['who'] extends 'public'
  ? RouteIdentity | null
  : F['who'] extends 'token'
    ? BearerIdentity
    : F['who'] extends 'admin'
      ? SessionIdentity
      : D extends 'session'
        ? SessionIdentity
        : D extends 'bearer'
          ? BearerIdentity
          : SessionIdentity | BearerIdentity;

export interface RouteContext<
  F extends RouteFacts,
  Params,
  Outcome extends RouteOutcome,
  D extends DoorKind = 'session',
> {
  request: NextRequest;
  params: Params;
  ip: string;
  /** Resolved by the credential door; non-null for every credential but `public`. */
  identity: RouteIdentityOf<F, D>;
  report: (outcome: Outcome) => void;
  body: BodyOf<F['body']>;
}

export interface RouteLimiters<F extends RouteFacts, Outcome extends RouteOutcome> {
  /** The IP ceiling, before the body is read. */
  ip?: (ip: string) => RateLimitPolicy;
  /** The subject ceiling, after the identity is resolved and before the body. */
  subject?: (identity: RouteIdentity, ip: string) => RateLimitPolicy;
  /**
   * The second ceiling for `ip+code`: it runs after the body is read and
   * before the handler, because its key is the body's code. Returning a result
   * answers it (a malformed code is refused here, above the code-keyed store).
   */
  code?: (input: {
    body: BodyOf<F['body']>;
    ip: string;
    report: (outcome: Outcome) => void;
  }) => RateLimitPolicy | HttpResult | null;
}

export interface RouteOptions<
  F extends RouteFacts,
  Params,
  Outcome extends RouteOutcome,
  D extends DoorKind = 'session',
> {
  handler: (context: RouteContext<F, Params, Outcome, D>) => Promise<HttpResult>;
  limiters?: RouteLimiters<F, Outcome>;
  /** Required for `body: 'multipart'`; the default JSON ceiling is 256 KB. */
  bodyMaxBytes?: number;
  /**
   * The refusal for a spent ceiling. Defaults to the shared 429 envelope. The
   * stage is passed too, so a route that reports its outcome can say which
   * ceiling refused (`ip`, `subject` or `code`) without guessing.
   */
  whenLimited?: (
    message: string,
    report: (outcome: Outcome) => void,
    limiter: 'ip' | 'subject' | 'code'
  ) => HttpResult;
  /** Which member door this route uses. A session cookie is the default. */
  door?: D;
  /** The verifier for `who: 'token'`; the seam owns the order and the 401. */
  authenticate?: (request: NextRequest) => Promise<BearerIdentity | null>;
  /** The Sentry level for a reported outcome; `info` by default. */
  severity?: (outcome: Outcome) => 'info' | 'warning' | 'error';
  /** The authenticated seam's error mapping (`mapError`, `whenFailed`). */
  errors?: HandlerPolicy;
}

export interface StreamRouteOptions<
  F extends RouteFacts,
  Params,
  Outcome extends RouteOutcome,
  D extends DoorKind = 'session',
> extends Omit<RouteOptions<F, Params, Outcome, D>, 'handler'> {
  handler: (context: RouteContext<F, Params, Outcome, D>) => Promise<Response>;
}

type ParamsInput<Params> = { params: Promise<Params> } | undefined;

/** Every route file's exported handler has this shape. */
export type RouteHandler<Params> = (
  request: NextRequest,
  context?: ParamsInput<Params>
) => Promise<Response>;

function fail(message: string): never {
  throw new Error(`defineRoute: ${message}`);
}

/** Incomplete facts fail at module load, which is a build failure, not a 500 at runtime. */
function assertFacts<
  F extends RouteFacts,
  Params,
  Outcome extends RouteOutcome,
  D extends DoorKind,
>(
  facts: F,
  options: RouteOptions<F, Params, Outcome, D> | StreamRouteOptions<F, Params, Outcome, D>
): void {
  const limiters = options.limiters ?? {};
  if ((facts.limiter === 'ip' || facts.limiter === 'ip+code') && !limiters.ip) {
    fail(`limiter: '${facts.limiter}' needs limiters.ip`);
  }
  if (facts.limiter === 'subject') {
    if (!limiters.subject) fail("limiter: 'subject' needs limiters.subject");
    if (facts.who === 'public') fail("limiter: 'subject' needs an identity, not who: 'public'");
  }
  if (facts.limiter === 'ip+code' && !limiters.code) {
    fail("limiter: 'ip+code' needs limiters.code");
  }
  if (facts.body === 'multipart' && options.bodyMaxBytes === undefined) {
    fail("body: 'multipart' needs bodyMaxBytes for the file's own ceiling");
  }
  if (facts.who === 'token' && !options.authenticate) {
    fail("who: 'token' needs authenticate(request)");
  }
}

async function applyCeiling<Outcome extends RouteOutcome>(
  policy: RateLimitPolicy,
  limiter: 'ip' | 'subject' | 'code',
  report: (outcome: Outcome) => void,
  whenLimited?: (
    message: string,
    report: (outcome: Outcome) => void,
    limiter: 'ip' | 'subject' | 'code'
  ) => HttpResult
): Promise<HttpResult | null> {
  if (policy.retryAfter) {
    const decision = await getRateLimitDecision(policy.key, policy.limit, policy.windowMs, {
      failClosed: policy.failClosed,
    });
    if (decision.allowed) return null;
    const refused = whenLimited
      ? whenLimited(policy.message, report, limiter)
      : rateLimited(policy.message);
    if ('redirect' in refused) return refused;
    return {
      ...refused,
      headers: {
        ...refused.headers,
        'Retry-After': String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))),
      },
    };
  }

  const allowed = await checkRateLimit(policy.key, policy.limit, policy.windowMs, {
    failClosed: policy.failClosed,
  });
  if (allowed) return null;
  if (whenLimited) return whenLimited(policy.message, report, limiter);
  return rateLimited(policy.message);
}

type StageResult = { ok: true; ip: string; body: unknown } | { ok: false; refusal: HttpResult };

/**
 * The stages that run before every handler, in the one order that holds:
 * ceiling, body (bounded), second ceiling.
 */
async function runStages<
  F extends RouteFacts,
  Params,
  Outcome extends RouteOutcome,
  D extends DoorKind,
>(
  facts: F,
  options: RouteOptions<F, Params, Outcome, D> | StreamRouteOptions<F, Params, Outcome, D>,
  request: NextRequest,
  identityValue: RouteIdentity | null,
  report: (outcome: Outcome) => void
): Promise<StageResult> {
  const ip = getClientIp(request);

  if (facts.limiter === 'ip' || facts.limiter === 'ip+code') {
    if (!options.limiters?.ip) fail('missing limiters.ip');
    const refused = await applyCeiling(options.limiters.ip(ip), 'ip', report, options.whenLimited);
    if (refused) return { ok: false, refusal: refused };
  }

  if (facts.limiter === 'subject') {
    if (!identityValue) fail("limiter: 'subject' reached with no identity");
    if (!options.limiters?.subject) fail('missing limiters.subject');
    const refused = await applyCeiling(
      options.limiters.subject(identityValue, ip),
      'subject',
      report,
      options.whenLimited
    );
    if (refused) return { ok: false, refusal: refused };
  }

  let body: unknown;
  if (facts.body === 'multipart') {
    if (options.bodyMaxBytes === undefined) fail('missing bodyMaxBytes');
    try {
      body = await readMultipartWithin(request, options.bodyMaxBytes);
    } catch (error) {
      if (!(error instanceof MultipartTooLargeError)) throw error;
      return { ok: false, refusal: tooLarge() };
    }
  } else if (facts.body === 'json') {
    try {
      body = await readJsonWithin(request, options.bodyMaxBytes ?? JSON_BODY_MAX_BYTES);
    } catch (error) {
      if (error instanceof JsonBodyTooLargeError) {
        return { ok: false, refusal: tooLarge() };
      }
      if (error instanceof SyntaxError) {
        body = null;
      } else {
        throw error;
      }
    }
  }

  if (facts.limiter === 'ip+code') {
    if (!options.limiters?.code) fail('missing limiters.code');
    const verdict = options.limiters.code({ body: body as BodyOf<F['body']>, ip, report });
    if (verdict && 'status' in verdict) return { ok: false, refusal: verdict };
    if (verdict) {
      const refused = await applyCeiling(verdict, 'code', report, options.whenLimited);
      if (refused) return { ok: false, refusal: refused };
    }
  }

  return { ok: true, ip, body };
}

/** A 413 for a body whose bytes never became resident. */
function tooLarge(): HttpResult {
  return jsonResult(
    413,
    { success: false, error: HTTP_FAILURE_COPY.bodyTooLarge },
    { headers: { ...NO_STORE } }
  );
}

/** The route's path, so one report is attributable without a per-route constant. */
function routeName(request: NextRequest): string {
  return request.nextUrl.pathname.replace(/^\/+/, '');
}

function createReport<Outcome extends RouteOutcome>(
  request: NextRequest,
  severity?: (outcome: Outcome) => 'info' | 'warning' | 'error'
): (outcome: Outcome) => void {
  return (outcome) => {
    Sentry.captureMessage(`${routeName(request)}: ${outcome.kind}`, {
      level: severity?.(outcome) ?? 'info',
      tags: {
        'route.outcome': outcome.kind,
        ...(outcome.scope ? { 'route.outcome.scope': outcome.scope } : {}),
      },
    });
  };
}

function asResponse(result: HttpResult | Response): Response {
  return result instanceof Response ? result : toNextResponse(result);
}

async function paramsOf<Params>(context: ParamsInput<Params>): Promise<Params> {
  return context ? context.params : ({} as Params);
}

/**
 * Builds a JSON route handler. The returned function is what Next calls; the
 * declaration is the facts object, and everything else is installed.
 */
export function defineRoute<
  const F extends RouteFacts,
  Params extends Record<string, string> = Record<string, string>,
  Outcome extends RouteOutcome = RouteOutcome,
  D extends DoorKind = 'session',
>(facts: F, options: RouteOptions<F, Params, Outcome, D>): RouteHandler<Params> {
  assertFacts(facts, options);

  return async (request, context) => {
    const params = await paramsOf(context);
    const report = createReport(request, options.severity);

    const run = async (identityValue: RouteIdentity | null): Promise<HttpResult> => {
      const stages = await runStages(facts, options, request, identityValue, report);
      if (!stages.ok) return stages.refusal;
      return options.handler({
        request,
        params,
        ip: stages.ip,
        identity: identityValue as RouteIdentityOf<F, D>,
        report,
        body: stages.body as BodyOf<F['body']>,
      });
    };

    if (facts.who === 'public') return toNextResponse(await run(null));

    if (facts.who === 'admin') {
      return toNextResponse(await withAdminUser(async (admin) => run(admin), options.errors ?? {}));
    }

    if (facts.who === 'token') {
      const authenticate = options.authenticate;
      if (!authenticate) fail("who: 'token' needs authenticate(request)");
      return toNextResponse(
        await withTokenCredential(
          authenticate,
          request,
          async (token) => run(token),
          options.errors
        )
      );
    }

    const door = options.door ?? 'session';
    const authorization = request.headers.get('authorization');
    if (door === 'bearer') {
      return toNextResponse(
        await withBearerUser(authorization, async (bearer) => run(bearer), options.errors ?? {})
      );
    }
    if (door === 'either') {
      return toNextResponse(
        await withSessionOrBearerUser(
          authorization,
          async (member) => run(member),
          options.errors ?? {}
        )
      );
    }
    return toNextResponse(
      await withAuthenticatedUser(async (member) => run(member), options.errors ?? {})
    );
  };
}

/**
 * The same policy for a handler that answers a stream. `withAuthenticatedStream`
 * keeps owning the member identity and the refusal; the stages run inside it so
 * a ceiling or an oversized body still ends before a byte of the stream exists.
 */
export function defineStreamRoute<
  const F extends RouteFacts,
  Params extends Record<string, string> = Record<string, string>,
  Outcome extends RouteOutcome = RouteOutcome,
  D extends DoorKind = 'session',
>(facts: F, options: StreamRouteOptions<F, Params, Outcome, D>): RouteHandler<Params> {
  assertFacts(facts, options);
  if (facts.who !== 'member' && facts.who !== 'public') {
    fail('defineStreamRoute supports who: member or public');
  }

  return async (request, context) => {
    const params = await paramsOf(context);
    const report = createReport(request, options.severity);

    const run = async (identityValue: RouteIdentity | null): Promise<Response | HttpResult> => {
      const stages = await runStages(facts, options, request, identityValue, report);
      if (!stages.ok) return stages.refusal;
      return options.handler({
        request,
        params,
        ip: stages.ip,
        identity: identityValue as RouteIdentityOf<F, D>,
        report,
        body: stages.body as BodyOf<F['body']>,
      });
    };

    if (facts.who === 'public') return asResponse(await run(null));
    return withAuthenticatedStream(async (member) => asResponse(await run(member)));
  };
}
