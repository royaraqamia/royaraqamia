# 0263. The refusal has one envelope, and a 401 is not a 403

## Status

Accepted (2026-12-11). Uses the copy source of
[ADR 0098](0098-a-ported-component-is-a-pair.md) for the sentences; leaves the
500 failure sentence of #1992 alone, and does not touch the MCP OAuth errors,
which answer through RFC 9728 and not through this envelope.

## Context

A request refused for want of an identity (401) or an entitlement (403) was
typed at the door that refused it. Measured before this decision: 97
`jsonResult(401|403, …)` calls across 38 files, two body shapes
(`{ error }` and `{ success: false, error }`), and five spellings of the 401
sentence — including `غير مصرّح` with a shadda nothing compared and an English
`unauthorized`.

The transport's own two defaults were the sharpest form of it: in
`authenticated-handler.ts` the `UNAUTHORIZED_BODY` and `FORBIDDEN_BODY`
constants were byte-identical, so which outcome a client got was legible only
from the status code. A body that says the same thing for "sign in" and "you may
not" cannot be rendered, logged or alerted on without the status beside it, and
every new route had to remember which of the shapes its neighbours used.

## Decision

1. **`backend/transport/refusal.ts` owns the refusal.** `unauthorized()` and
   `forbidden()` each return the status, the one body shape
   `{ success: false, code, error }`, a stable machine `code`, and
   `Cache-Control: no-store` — a refusal belongs to one request's identity, so
   it is never cached. `rateLimited()` answers 429 in the same envelope with
   `rate_limited`, because the ceiling is a third refusal and the client reads
   one shape.
2. **A 401 and a 403 differ in the body, not only in the status.** The codes are
   `unauthorized` and `forbidden`; the sentences are the copy source's. A route
   that means something narrower passes its own code — `session_expired` is what
   the push client redirects a member to the sign-in page on — and the default
   sentence stays.
3. **The sentences live in `shared/copy/http-refusal.json`.** The generated
   `backend/transport/refusal-copy.ts` is the only module that reads them, so
   `check:copy` owns their text and `check:arabic` owns their spelling. The
   shadda variant and the English `unauthorized` are gone by construction rather
   than by a find-and-replace somebody has to repeat.
4. **The seam adopts it, and the policy keeps its say.** The transport's
   defaults, `withAdminUser`, the streaming session seam, LinkSnap's bearer
   door, `errorResult`/`planRefusalResult` for a 401/403 `AppError`, and
   `checkRateLimitApi` all answer through the module. A controller's own
   refusal is a call to it, so a route can still carry its own sentence or
   contract field (`forbidden({ extra: { state } })`) without inventing a shape.
5. **A gate holds it.** `npm run check:refusals` refuses an inline
   `jsonResult(401|403, …)` or a refusal sentence typed into an `error` field
   anywhere in `backend/` or `app/`. It runs in the Code Quality job, so the
   count of hand-typed refusals cannot grow back one route at a time.

## Why not the alternatives

- **A find-and-replace that only unifies the sentence.** It leaves the defect
  that matters: the two defaults stay identical, the two shapes stay split, and
  the next controller retypes the literal because nothing refuses it.
- **An ESLint `no-restricted-syntax` rule instead of a script.** The body shapes
  span multiline literals and `toNextResponse(jsonResult(…))` wrappers, which a
  syntax selector matches awkwardly, and the copy sentence is a string the
  linter has no reason to know. The script checks text and is proven by a
  fixture, which is the same shape every other repo-wide gate here uses.
- **Reading the refusal from the `AppError` alone.** Some 401s are not refusals
  of an identity at all: LinkSnap answers a wrong password with its own sentence
  and its own 401. The envelope carries that message and code; a status-only
  mapping would replace it with «غير مصرح».

## Consequences

- A client reads one refusable body whatever the door: `success: false`, a
  `code` to branch on and the sentence to print. The 401 and the 403 no longer
  read the same.
- Every refusal is `no-store`, including the 64 of the 97 old sites that
  answered without the header and could be served from a cache to the next
  reader.
- `POST`/`GET` handlers keep their own statuses and policies; only the body and
  its owner moved. The 500 failure sentence and its variants stay #1992's.
- Adding a refusal variant is now a decision in one file and a sentence in one
  copy source, not a new spelling at every route.
