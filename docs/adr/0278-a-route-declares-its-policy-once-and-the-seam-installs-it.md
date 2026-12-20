# 0278. A route declares its policy once, and the seam installs it

## Status

Accepted (2026-12-13). Replaces the hand-verified half of the manifest gate
(#2462, #2468), and extends
[ADR 0276](0276-telemetry-carries-an-outcome-not-the-input.md) from one route to
every route the descriptor admits. Closes #2470.

## Context

`security/api-surface.json` shipped with 208 rows and a gate that verified them
against the handler (#2462, #2468). It worked, and it recorded three things it
could not make true:

- **The order was a claim.** `POST /api/certificates/verify` counted its ceiling
  inside `CertificateVerifier.verifyCertificateByCode`, reached through a
  factory, as an injected `deps.checkRateLimit`. The gate could prove the module
  was on the import chain and still called a limiter; it could not prove that
  call ran for the request — which is exactly the defect #2452 fixed by hand.
- **The credential was a vocabulary.** `who` was read from a list of guard
  symbols. The community feed's `resolveFollowingSession` was not on the list, so
  a route that personalizes by session read as `public` and the row could not
  say why.
- **A JSON body had no ceiling.** 98 routes read `await request.json()` with
  nothing in front of it (#2101), recorded as a ratchet rather than fixed.

A manifest can state that a ceiling runs first. It cannot make it run first.

## Decision

Every route is built through one descriptor that **installs** the policy at the
seam (`backend/transport/route.ts`), and the manifest is rendered from it:

```ts
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => communityEngagementRateLimitPolicy(ip) },
    bodyMaxBytes: CONTENT_BODY_MAX_BYTES,
    handler: async ({ body, ip }) => getPostEngagement(body),
  }
);
```

- `who` runs the credential door before the handler: `public`, a session,
  bearer or either member, admin, or a route-supplied token verifier
  (`backend/transport/token-handler.ts`). `defineStreamRoute` is the same door
  for a handler that writes its own `Response`, so an event stream still starts
  only after the credential and the ceiling.
- `limiter` runs `checkRateLimit` before the body is read and the work starts.
  `ip+code` runs the IP ceiling, then the body, then the code keyed ceiling, in
  that order — the ordering #2452 had to establish by reading the service.
- `body` reads through `readJsonWithin` (new, beside `readMultipartWithin`) or
  `readMultipartWithin`, with a byte ceiling and a `413` before the bytes are
  resident. There is no way to declare `json` and read it unbounded.
- `telemetry` hands the handler `report({ kind, scope? })`. The seam is the only
  caller of `captureMessage`, and it composes the tags itself, so an `extra` bag
  cannot reach the sink from a route (ADR-0276).
- The four facts are a **literal** first argument. The gate parses that object
  and renders the row (`npm run check:public-surface -- --write`), so a row and
  its code cannot disagree. A fact behind a variable fails the gate.
- A route that still exports a raw `GET`/`POST` fails the gate unless it is on
  the dated list in `security/api-surface-exemptions.json`. A migrated route
  that is still listed fails, a group that matches no route fails, and the whole
  list fails on its expiry date — so the migration can only move forward.
- The gate walks every `app/**/route.ts`, not only `app/api/**` (#2628): the
  internal apps, auth API, MCP OAuth routes, short-link redirect, metadata and
  download handlers are on the same manifest and exemption contract. A route
  handler cannot read a JSON or multipart body without `readJsonWithin` /
  `readMultipartWithin`; a new body read outside `app/api` cannot join the
  `#2101` ratchet.

The seam refuses an incomplete declaration at module load — `limiter: 'ip'`
without `limiters.ip`, `who: 'token'` without `authenticate` — which surfaces as
a build failure, not a request that silently runs uncapped.

## Consequences

- The gate covers every App Router handler (#2628): the 69 handlers outside
  `app/api` now have manifest rows. The 43 internal-app handlers moved behind
  `defineRoute` and the short-link redirect did too; the auth, MCP OAuth,
  metadata, download and three linksnap routes remain dated exemptions with
  bounded body reads and their credential/limiter ordering made explicit.
- Five routes are migrated in this change: the community group's public reads
  (`index`, `search`, `following`), its engagement read and its comment read and
  write. Their rows are rendered, and the two bounded JSON routes leave the
  `#2101` ratchet (98 → 96).
- The community routes' ceiling now runs **before** query validation, where it
  used to run after it. That is the descriptor's order, and the one #2452
  established for the verifier: a malformed request that a spent budget would
  have refused is now refused by the budget. The tests record the new order.
- `who: 'public'` no longer means "reads no session". It means "a guest is
  answered", and `following` is the honest case: the cookie personalizes the
  same public answer. The old rule existed to catch a wrong claim; the
  installed door makes the claim structural.
- The remaining 203 routes keep their hand-written rows and their group
  exemptions until their group's pull request. The gate is truthful throughout:
  a legacy row is still checked by the old rules, a migrated row by its render.
- The certificate verifier's injected ceiling and telemetry are still the
  uncovered case; they migrate with the certificates group, and the `ip+code`
  ordering is covered by the seam's fixture until then.

## Alternatives rejected

- **Keep verifying rows by hand and add the JSON reader.** Fixes #2101's bytes
  and leaves the order and the credential vocabulary as claims a person makes.
- **A descriptor that only declares, and a wrapper that reads the declaration.**
  A row rendered from a declaration that the wrapper does not install is the
  same mirror with more indirection.
- **Migrate all 208 routes in one change.** The issue's own slicing: a group per
  pull request, because a reviewer cannot hold 208 guard moves at once.
- **One adapter per route for the token doors.** The seam owns the order and the
  `401`; the route supplies only its verifier, so the 17 token dialects do not
  become 17 wrappers.
