# 0276 Telemetry carries an outcome, never the input that produced it

Date: 2026-12-13

## Context

`docs/security.md` names the values the app never logs or leaks, and the log
stream honours that list. The error tracker did not. The certificate verifier —
the one public, unauthenticated endpoint whose input is a secret, because a code
is the only thing between the public and a student's name — reported every
outcome to Sentry with the caller's input attached: the raw code and the
visitor's IP in `extra`, plus `student_name` on success (#2452). `extra` reached
`Sentry.captureMessage` unchanged and neither `sentry.server.config.ts` nor
`sentry.edge.config.ts` installed a `beforeSend`.

Two properties made it worse than three careless lines. The report ran on a
branch **in front of** the rate limit — a malformed code is answered before the
ceiling is consulted — so an anonymous caller could write to the processor for
free, while a caller who was demonstrably over the limit still got a report.
And the sink was unguarded in general: the next `captureMessage` in the news
resolver, the assistant or a chat path would put a member field on the wire and
nothing would fail.

Deleting the three `extra` fields fixes today's call sites and leaves the sink
exactly as it was, which is the version where the same defect returns in a
different feature.

## Decision

- **The SDK stops collecting on its own.** `backend/config/sentry-telemetry.ts`
  is spread into both runtime configs and turns off `userInfo` (populated from
  instrumentation by default in SDK 11), `cookies`, `httpHeaders`,
  `urlQueryParams`, `databaseQueryData` and `stackFrameVariables`, and passes
  `httpBodies: []`. The request an error interrupts is often the request carrying
  the secret, and a body is the largest thing an anonymous caller could have had
  the origin store at a third party. Stack-frame variables go for a different
  reason: a bundle renames the local that holds the code, so no key-name filter
  can reach it.
- **Every event is scrubbed on the way out.** `beforeSend` runs
  `scrubTelemetryEvent` (`backend/shared/sentry-scrubber.ts`): a denylist of key
  roots matched against the words a key is made of, applied to `extra`, `tags`,
  `user`, `contexts`, breadcrumb data and the request, and an event larger than
  64 KB is dropped rather than sent uninspected. A denylist because the failure
  being prevented is a _future_ call site that passes a member field by mistake.
  Matching is greedy — `statusCode` is filtered too — because under-dropping
  publishes a student's name and over-dropping empties a field.
- **A report is a closed union.** `CertificateVerifierDeps.report` takes
  `{ kind: 'invalid-format' | 'rate-limited' | 'not-found' | 'verified' }` (with
  `scope` on the rate-limit case) and nothing else. There is no `code` and no
  `student_name` field for a caller's value to travel in, so the rule is a
  contract the compiler holds rather than a note a reviewer has to remember.
- **The ceiling comes first.** The IP limit is consulted before format
  validation, so a caller over the limit is answered by the limit and gets one
  report per rejected request instead of one per attempt. Format validation then
  runs above the code-keyed limiter, so only a well-formed code creates a key in
  that store — the limiter no longer takes arbitrary caller bytes as a key.
- **A malformed request is still reported, below the ceiling.** It is not an
  incident, but an unusual count is the signal that a bot is probing; dropping
  the report entirely would trade one blind spot for another.

## Consequences

- A `captureMessage` that hands over a certificate code, a member's name, an
  email or an IP is filtered at the seam. `grep -rn "captureMessage" backend/`
  finds no call site passing one, and the grep is no longer the only defence.
- The community view counter's rate-limit report loses the visitor's IP for the
  same reason: the post slug is public, the address is not.
- The verifier's unexpected-error path carries neither the code nor the IP —
  that path is the one a caller reaches most cheaply.
- HTTP status codes no longer reach the error tracker as `statusCode` /
  `http.status_code`; the message, level and tags remain. Accepted, because
  `code` cannot be a word this sink keeps in any position.
- The scrubber is a pure module with its own tests, so it is exercised without
  booting the SDK in a test process.

## Alternatives rejected

- **Deleting the three `extra` fields and stopping.** Fixes three call sites and
  leaves the next one unguarded.
- **An allowlist of event shapes.** Every future report would have to be listed
  before it could be sent, which turns a security gate into a release checklist;
  the denylist fails toward an empty field instead.
- **Lowering the level or turning Sentry off on these branches.** Trades
  observability for the same unguarded sink.
- **Scrubbing in `captureMessage` wrappers at each call site.** The same rule in
  several places is the same rule forgotten in one; the seam is where it holds.
- **Keeping the SDK's default request collection and relying on its sensitive
  value filtering.** That filter knows key names; the certificate code is a
  POST body with no name to recognise.

## Amendment — 2026-12-13: the assistant's content capture

The first pass left `genAI`/`mcp` inputs and outputs at their default (on),
because turning them off trades debugging detail for privacy on a path the
finding did not name, and that is the owner's call rather than a side effect of
this one.

It is off, on the owner's decision. A prompt is the same class of data as a code
— the member's own words, the largest payload the origin can be made to send a
processor — and an assistant call is exactly the path where an error carries
them. `messages` also joined `SENSITIVE_KEY_ROOTS`, so a future call site that
passes `gen_ai.input.messages` by hand is filtered by the scrubber as well as
blocked at collection. The cost is real and accepted: a failed assistant call
now names the operation, not the conversation.

## Amendment — 2026-12-13: the HTTP path reports through the route seam

The certificate route moved behind the descriptor (#2470, ADR-0278). Its two
ceilings and its format check now run at the transport seam, so the route no
longer owns a `report` dependency: it declares `telemetry: 'outcome'` and the
seam sends one message per outcome, tagged `route.outcome` and
`route.outcome.scope`. The closed union is unchanged — it is the route's type
parameter, still without a field a code or an address could travel in — and the
chat and MCP callers keep `verifyCertificateByCode` with the original
`CERTIFICATE_REPORT_MESSAGES` sink, because they are not behind that seam.
