# The edge caches the public document, and a cron keeps the origin awake

Measured on the live origin on 2026-11-14, the day after the Render migration and before the Cache
Rules existed:

```text
/                    cf-cache-status: DYNAMIC
/community/explore   cf-cache-status: DYNAMIC
/_next/static/*.js   cf-cache-status: HIT
```

ADR-0175 made the public documents cacheable — they carry `s-maxage` — and ADR-0177 purges them at a
deploy. Neither put a Cache Rule on the zone, and Cloudflare does not cache HTML by default. So the
only work the edge did was hashed assets, and every pageview reached the 0.1-CPU origin. That is the
first wall a marketing push would hit: a burst of ten page loads is ten renders queued behind each
other, not ten cache hits.

The second wall is the free plan's spin-down. Render stops a Free service after 15 minutes without
inbound traffic and takes about a minute to start it. With 5–10 people online, the site is idle for
most of the day, so the first visitor after every gap pays that minute.

## The decision

1. **Cache the public document at the edge.** Three Cache Rules, kept in `docs/edge-cache.md`:
   public documents (`/`, the static pages, `/community/explore`, `/community/<slug>`, the Quran and
   Athkar surfaces, `/verify`), optimized images (`/_next/image`), and the versioned APKs
   (`/android/*.apk`). Edge and browser TTL both respect the origin's `s-maxage`.
2. **Never widen it to the zone.** `/community` is the member's feed and is `private, no-store`;
   `/account`, `/admin`, `/chats`, `/auth`, `/u/**`, `/mcp` and `/api/**` authenticate themselves.
   "Cache Everything" is the one setting that would turn the feed into a cross-member leak
   (ADR-0176), so it is forbidden, not merely discouraged.
3. **Keep the origin warm through the active hours.** `workers/warm/` is a free Cloudflare Worker
   Cron Trigger that requests `/manifest.json` every five minutes from 05:00 to 20:55 UTC (08:00 to
   23:55 in Baghdad). Sixteen hours a day is ~480 of the 750 free instance-hours a month, leaving
   ~270 for `downloader-host`. A 12-hour window is the fallback if that service starts running long.
4. **Measure the rules.** `npm run check:edge` requests each public path twice and requires the
   second answer to be `HIT`/`REVALIDATED`; it also asserts the private paths are not cached and the
   feed keeps `private, no-store`. The rules are dashboard state, so this script is the regression
   test the repository can run.

## The alternatives, and why they are worse

- **No warm window.** Simplest, and the first visitor after every quiet period waits about a minute.
  For a product trying to convince its first users, that is the worst possible first impression.
- **Warm 24/7.** 720–744 hours leaves almost nothing for `downloader-host`, and one long download
  run suspends the whole workspace. The window is a budget, not a preference.
- **A GitHub Actions cron for the ping.** GitHub's schedule drifts 5–15 minutes and has a five-minute
  floor; a 15-minute spin-down timer is exactly the window that drift misses.
- **Cache Everything plus a cookie bypass.** It nearly works, and one path missing from the bypass is
  a cross-member leak. The explicit public list is longer to write and safe to reason about.
- **A paid plan.** The first paying user buys `0.5c-512mb` (ADR-0186's consequence); none of this
  changes that. The edge work makes the free instance survive until then.

## Consequences

- **A marketing burst is a CDN problem.** The door is a single prerendered document; the first
  request fills the edge and the rest are `HIT`.
- **The APK stops spending the origin's 5 GB.** One rule turns a 7.4 MB download served through
  Render into an edge hit.
- **The first visitor before 08:00 still waits.** The window is active hours, not 24/7.
- **The rules are not in the repository.** A deleted rule is invisible until `check:edge` runs; run it
  after any Cloudflare change and after a deploy that touches the public paths.
- **The warm window costs instance-hours, not money.** The meter is shared with `downloader-host`;
  the table in `docs/edge-cache.md` is what keeps that trade visible.

## Amendment — the public API reads (2026-11-14)

The first version of this decision kept `/api/**` entirely off the edge. That was too broad for the
reads that are public by construction — the rates board and series, the community index, open
training cohorts, consultation packages, the public profile row, athkar and the version — and the
whitelist shape made it safe to add them: a path that is not listed is not cached, whatever its
header says.

Rule 4 in `docs/edge-cache.md` names those reads, and `publicEdgeCache(seconds)` is how a handler
opts in with `s-maxage`. `/api/news/board` stays `no-store` because its body is shaped by the
reader's plan (ADR-0093); every authenticated read keeps the `no-store` the authenticated seam
already gives it, and `scripts/__tests__/api-cache-contract.test.ts` keeps a new route from
forgetting which of the two it is.

## Amendment — two chats documents are public, and the matrix owns the verdict (2026-12-13)

Rule 2 above lists `/chats` among the paths that authenticate themselves, and that was right when the
only chats document was the thread. ADR-0244's 2026-12-08 amendment moved the conversation list to
`/chats` as a data-free prerendered shell and added `/chats/start`, the public visible-directory
picker the list's «محادثة جديدة» button opens, so the surface now ships four documents with two
postures: the list and the picker are the same bytes for a guest and a member, and the member's rows
arrive from `/api/chats/…`; the thread (`/chats/[id]`) and the composer (`/chats/new`) are not.

Measured on 2026-12-13: `/chats` answered `cf-cache-status: DYNAMIC` with `s-maxage=31536000` while
`/notes` answered `HIT` with the same header shape, and `/chats/start` did the same at
`s-maxage=300`. The document's first byte cost 213–396 ms against 28–47 ms for a cached sibling, a
third of the 900 ms cold-open budget before any client code ran — on the bottom bar's third
destination, where every tab open is a document load (#2451).

So rule 1 in `docs/edge-cache.md` now names `/chats`, `/chats/start` and `/cards` exactly (never
`/chats/` or `/cards/` prefixes: the thread, the composer, `/cards/[deckId]` and
`/cards/shared/<token>` stay uncached), and also the five product roots the dashboard had already
started caching without the repository — `/notes`, `/habitflow`, `/spendtrack`, `/news` and `/rates`.
`/cards` is decided public rather than by omission: ADR-0073 made it a data-free shell, and its
document is identical for a guest and an account.

The reason the paths were missing from all three places is that nothing made a decision reachable
from a route. Each surface row in `perf/surfaces.json` now carries `edge: "public" | "private" |
"never"` (per route where one surface ships both), `docs/specs/surfaces.md` renders it, and
`npm run check:surfaces` fails when a row has no verdict, when a `public` row names a route that
cannot prerender, when a public document is not probed by `npm run check:edge`, or when a probed path
disagrees with its row. The dashboard rule stays the owner's manual step and the document's
expression stays written by hand from the same table; the difference is that a route can no longer be
added without deciding, and the check can no longer be blind to a path it never listed.

`/chats/new` now carries `private, max-age=0, must-revalidate` in `next.config.js`. Its build output
otherwise promises `s-maxage` to a shared cache the rule refuses, which is the contradiction
`check:edge` reads as a failure; `private` and not `no-store` keeps the device's own worker able to
replace its copy (#1985).
