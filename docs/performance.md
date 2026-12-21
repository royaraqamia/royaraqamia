# Performance Baseline & Budget

The shipped-weight baseline for the performance program (issue #118). Every
change in that program is measured against these numbers, and `npm run
perf:check` fails the build when a route pushes past its budget.

## What is measured

`scripts/perf-baseline.mjs` reads the `next build` output statically — no server
or network — and reports **raw and gzip** bytes per category for each route:

| Category | What it covers                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| `html`   | The prerendered HTML for the route (including inline RSC payload)                                                     |
| `js`     | Same-origin module scripts the HTML requests (see [Post-paint script weight](#post-paint-script-weight) for the rest) |
| `css`    | Stylesheets the HTML links                                                                                            |
| `fonts`  | Font preloads plus `woff2` files referenced from those stylesheets                                                    |
| `legacy` | `<script nomodule>` polyfills — **reported, excluded from TOTAL**                                                     |

`legacy` is excluded on purpose: a modern browser (including the low-end Android
devices this program targets) never requests a `nomodule` script, so counting
the polyfill chunk would overstate what those devices download. It stays visible
so the chunk cannot grow unnoticed.

**Why the chunk is kept.** Dropping it was considered once real traffic was
measured: over a 7-day window every visitor was on an ES-module browser — Chrome
/ Edge / Samsung / Firefox, Mobile Safari, and the Chromium-based Instagram and
Facebook in-app browsers. No IE11 and no legacy Android, so nothing in the
audience fetches the polyfill. It also cannot be removed through configuration:
Next imports it from the client runtime entry, so the only route out is
post-build surgery on the framework's output for a file no user downloads.
Instead the gate is guarded — `npm run perf:check` fails if the polyfill is ever
loaded without `nomodule`, which would turn it into a blocking download for
everyone.

Images are out of scope here; they are handled by the image-compression ticket
in the same program. Runtime metrics (INP, long tasks, dropped frames) are a
separate concern — this tool measures transferred weight only. See
[Runtime budget](#runtime-budget) and [Launch and tap](#launch-and-tap) for the
field measurements that cover them.

## Commands

```bash
npm run build                  # perf tooling reads .next, so build first
npm run perf:baseline          # report the current numbers + budget status
npm run perf:check             # same, but exit 1 on a budget breach (used in CI)
npm run perf:baseline:update   # re-record perf/baseline.json after an intended change
npm run perf:weight            # live drill: exit 1 on a breach (not a merge gate)
npm run perf:weight:report     # same, but report only (the daily audit uses this)
npm run perf:runtime           # price scripts fetched after load in Chromium, report only
npm run perf:runtime -- --check # same, but exit 1 above perf/runtime-weight.json
npm run perf:runtime -- --update # re-record the measured values, keeping the ceilings
npm run perf:runtime -- --probe-error # also price the reporter fetched on an error
```

Point it at other built routes, or a different build directory:

```bash
node scripts/perf-baseline.mjs --routes /,/community,/terms
node scripts/perf-baseline.mjs --public-dir public
node scripts/perf-baseline.mjs --json          # machine-readable output
```

The live mode reads the origin rather than `.next`, so it needs no build:

```bash
PERF_ORIGIN=https://royaraqamia.com node scripts/perf-baseline.mjs --live --check
node scripts/perf-baseline.mjs --live --routes /,/notifications   # a subset
node scripts/perf-baseline.mjs --live --json                      # machine-readable output
```

## Baseline

Recorded from the landing page (`/`) and committed as `perf/baseline.json`. Raw
values; `legacy` is not part of the total.

| Category  | Raw       | Gzip         |
| --------- | --------- | ------------ |
| `html`    | 203.9 KB  | 29.2 KB      |
| `js`      | 641.5 KB  | 200.6 KB     |
| `css`     | 317.7 KB  | 46.9 KB      |
| `fonts`   | 160.5 KB  | 160.5 KB     |
| **TOTAL** | 1323.6 KB | **437.2 KB** |
| `legacy`  | 110.0 KB  | 38.7 KB      |

The baseline now records five routes — `/`, `/community`, `/scan`, `/terms` and
`/habitflow` — so a per-surface stylesheet that regresses is visible on the route
that pays for it, not only on the landing page. The table above is `/`, the route
with the largest stylesheet.

`fonts` raw and gzip match because `woff2` is already compressed: `gzip` here means
"gzip when that helps, otherwise raw", so the fonts ceiling is in effect a raw-size
ceiling rather than an inflated one.

Sizes are environment-sensitive by a few percent, so treat small deltas as
noise. The budget is the guard; the baseline is the reference the program's
tickets measure their wins against.

## Budget

`perf/budget.json` is the single source of truth for the ceilings, in gzip KB:

- `measure` lists the routes the **static** report covers by default (`--routes`
  overrides). The live gate does not read it: its route list comes from
  `perf/surfaces.json`, so a surface added to the matrix is priced by the next
  run without anyone remembering to add it to a second list (#1662). That same
  matrix list is priced from the branch's own build by the loopback document
  gate in `perf-runtime-ci.mjs`, so a per-request route is caught on its pull
  request rather than waiting for the daily audit (#2248).
- `default` applies to every route; `routes.<path>` overrides it per route.
  A live route that redirects is checked against the ceiling of the document it
  actually serves, not the one it was requested at.
  Route keys are normalized, so `community`, `/community` and `/community/` all match the same route.
  Every dynamic pattern in `perf/surfaces.json` and every concrete
  `weightSamples` path must resolve to a key under `routes` — the pattern itself
  or its exact sample path. `default` is a fallback for a metric a route does
  not constrain, not a ceiling for a document class; `npm run check:surfaces`
  fails a pattern that resolves to nothing (#2521).
- A route key may also be a dynamic pattern such as `/quran/[surah]`. It expands
  through `perf/surfaces.json`'s `weightSamples` to the concrete paths the gate
  prices, so every published sample of that pattern is held to one ceiling.
  That matters when a segment changes the document's weight: the surah reader
  prices both Al-Fatiha and Al-Baqarah, and the pattern's ceiling has to cover
  the heavier one. An exact key always wins over a pattern.
- Available metrics: `totalGzipKb`, `jsGzipKb`, `cssGzipKb`, `cssRawKb`, `htmlGzipKb`,
  `fontsGzipKb`. All but `cssRawKb` are gzip; `cssRawKb` reads the stylesheets'
  **raw** bytes, the size the parser walks through, which is the number the
  per-surface split in #497 is held to. A metric absent from both `default` and
  the route's override is simply not constrained.
- `shell` is a top-level row, not a route override: it prices the stylesheets
  `app/layout.tsx` loads on every route, apart from any route total. It takes
  `cssRawKb` and `cssGzipKb`, and `npm run perf:check` reads it from the build's
  client-reference manifest. A route's CSS is the shell plus that surface's
  chunk, so a regression in the shared term now fails as "the shell grew"
  instead of as several routes near the same ceiling (#1931). The live gate
  reads the origin, which ships no manifest, so the shell ceiling is enforced by
  the build gate and the live report says so.
- Ceilings sit a few percent above the current baseline: they catch
  **regressions**, not intentional reductions.

Edit the file to change a ceiling. The values are deliberately not copied here,
so the docs cannot drift from the guard.

**Ratchet policy.** As program tickets land, lower the ceilings to the new
measured values so the win cannot silently leak back. Reductions never trip the
budget; only growth does, which is the point.

## Stylesheets by surface

Every route used to ship one stylesheet: the union of every product's utilities
(HabitFlow, SpendTrack, LinkSnap, Community, the Quran reader, the
admin dialogs, the editor), so a visitor reading `/terms` parsed all of it
(issue #497). Tailwind compiles utilities from the files it can see, and the old
`@import 'tailwindcss'` could see the whole repository.

The fix is one stylesheet per surface, cut by route rather than by component:

| File                    | Loaded by                                         | Holds                                                |
| ----------------------- | ------------------------------------------------- | ---------------------------------------------------- |
| `app/global.css`        | the root layout, on every route                   | tokens, resets, chrome, shared primitives, hand CSS  |
| `app/surface.css`       | imported by every entry above                     | the Tailwind preamble both sides must agree on       |
| `app/<surface>/app.css` | that surface's layout (or its pages)              | the sources that surface's components are written in |
| `app/landing.css`       | `app/page.tsx`                                    | the landing sections                                 |
| `app/marketing.css`     | the pricing/privacy/security/terms/app-info pages | those five pages                                     |
| `app/leads.css`         | the training, request-project and hire layouts    | the three lead forms and their shared sections       |

`surface.css` is what keeps the two compilations honest: it declares
`source(none)` (nothing is scanned unless an entry lists it), imports
`theme.css` (so a token resolves identically on both sides), declares the `dark`
variant once (so a surface cannot silently fall back to
`prefers-color-scheme`), and imports Tailwind _unwrapped_ — the same layer names
as the shell (ADR-0132). `global.css` then lists the root layout's sources and
nothing else, and a surface entry lists its own.

Both stylesheets therefore meet in the same `utilities` layer, and a class
emitted by one chunk beats a _different_ class emitted by the other by document
order: Next appends the route's chunk after the shell's. That is the order the
app relies on, and it is why the surface import is not wrapped in a layer —
`@import 'tailwindcss' layer(surface)` takes Tailwind's Preflight into that
layer, so a surface's `h1 { font-size: inherit }` outranked every heading
utility the shell ships and `/quran`'s title measured 16px instead of 48px.

What that order cannot protect is a _shell_ component that pairs a base utility
with a breakpoint variant: whichever surface emits that base class wins the
property, and the `sm:`/`lg:` step silently drops. That is a code rule, not a
stylesheet one — write `max-sm:pt-5 sm:pt-6`, never `pt-5 sm:pt-6` —
`npm run check:layers` fails it, and `DialogContent`'s `phone="sheet"` prop
exists because a surface that must change a primitive's property is a case for a
prop, not for an overriding className (ADR-0132).

Adding a surface is three lines: create `app/<surface>/app.css`, `@source` the
surface's route directory and the `frontend/ui/**` directories its components
import, and `import './app.css'` from the layout that owns the segment. A
component that a surface imports from another surface's directory must be listed
in both entries — the shell is the only place that is shared by definition.

What the split does not remove: two chunks that are both loaded still carry the
utilities they have in common, because each is an independent Tailwind
compilation. That overlap is the price of deferring, and it is why the shell is
kept to chrome rather than chrome plus the landing page.

Measured on the build that landed it:

| Route    | CSS raw before | CSS raw after |
| -------- | -------------- | ------------- |
| `/`      | 534.2 KB       | 317.7 KB      |
| `/terms` | 534.2 KB       | 276.8 KB      |
| `/scan`  | 534.2 KB       | 276.9 KB      |

`default.cssRawKb` in `perf/budget.json` is the ceiling that holds this: no route
may exceed 340 KB of stylesheet.

### The shell's own row

The split left the shell unmeasured, and the shell is the term that does not move
between routes: 244,655 B of the 350 KB ceiling on 2026-11-27, with 80-85% of its
rules matching nothing on the routes the audit walked (#1931). Adding a component
to `frontend/ui/shared` therefore appeared as several routes at 98% of a budget at
once, with no number naming the cause.

`npm run perf:check` now prices the layout's stylesheets separately and prints
them beside every route's total:

```text
/community
  category   raw       gzip      delta
  ...
  TOTAL      327.7 KB  48.5 KB   +1.5 KB
  shell      241.0 KB  36.1 KB   74% of css raw

Shell (app/layout.tsx, loaded by every route)
  css 241.0 KB raw, 36.1 KB gzip, 2 chunk(s): <hash>.css, <hash>.css
```

The files are read from `entryCSSFiles["[project]/app/layout"]` in the build's
`page_client-reference-manifest.js`, which is the only artifact that names the
layout's CSS apart from a page's. `perf/budget.json`'s `shell` row is the ceiling:
a regression there fails `perf:check` as a shell breach, not as a route one. The
live gate cannot read a manifest from the origin, so it reports the shell inside
each route total and leaves this ceiling to the build gate.

Two rules keep the row honest, both enforced by `npm run check:layers`:

- a shell `@source` must be reachable from a component `app/layout.tsx` imports —
  a directory no chrome component draws compiles utilities every route pays for
  and none draws;
- a shell `@source` may not be named by a surface entry too. Two independent
  Tailwind compilations of the same files emit the same utilities twice, so the
  route pays for them in the shell's chunk and in its own. `frontend/ui/shared`
  left `/chats` and `/notifications` for this reason, and `frontend/ui/navbar`,
  `frontend/ui/apps` and the connected-apps view left `/mcp`; their classes still
  arrive from the shell.
  `/chats/new` measured 347.0 KB raw before that removal and 282.3 KB after it.

A directory stays in the shell when the chrome draws part of it (the navbar, the
primitives, `frontend/ui/shared`). One that only a surface draws belongs to that
surface's entry: the Recitation's player bar is chrome and stayed, and the
reader's components moved to `app/quran/app.css`. Narrowing the shared
directories themselves is a surface-boundary change (#497), not a shell one.

## Runtime budget

Shipped weight is only half the goal: the program exists to make the site _feel_
instant, and `perf:check` cannot see that axis (ADR 0004). The runtime budget is
the field measurement that can, taken from real users rather than build
artifacts.

| Metric | Ceiling | What it covers                                              |
| ------ | ------- | ----------------------------------------------------------- |
| INP    | 200 ms  | Interaction responsiveness — the metric this program is for |
| LCP    | 2500 ms | Largest Contentful Paint — perceived load                   |
| CLS    | 0.1     | Layout stability                                            |
| TTFB   | 800 ms  | Server response — a diagnostic when LCP regresses           |

The ceilings are the Web Vitals "good" thresholds. `perf/runtime-budget.json` is
the single source of truth: it holds the ceilings, the aggregation (`p75`), the
window (`7d`) and the recorded baseline, so this page cannot drift from it.

**Source.** `<WebVitalsReporter />` in the root layout observes LCP, CLS, INP
and TTFB and posts one `kind: 'vitals'` record to `/api/app-perf` when the
document is hidden. The controller writes the record twice: one `[app-perf]` log
line for a live tail, and one row in `public.perf_samples` for the report. The
row carries the same four numbers and the platform — no URL, path, user or
session. Aggregate the `kind: 'vitals'` rows to a p75; a mean would hide the slow
tail this program targets. This replaces Vercel Speed Insights, which left with
the origin's move to Render (ADR-0174) because its beacon 404s there and the CSP
never allowed Vercel's ingest host (#1498). The reporter is same-origin, so no
`connect-src` change is needed.

**Reading it.** `npm run perf:field` reads the table; see [Launch and tap](#launch-and-tap)
for the command and the window. Nothing here is CI-gated: runtime is real-user data, not a
build artifact, so it cannot fail a pull request. It is a monitoring budget: review it after a
change lands and treat a p75 regression against a ceiling as a bug, not a style choice.

**Ratchet policy.** When a change lands an improvement, re-record the baseline in
`perf/runtime-budget.json` so the next change is measured against a new floor.
The ceilings stay at the Web Vitals thresholds; only the baseline moves.

**Window limit.** `perf/runtime-budget.json` fixes the aggregation window at
`7d`, and `public.perf_samples` keeps 60 days (below), so a budget window is
always answerable from the table. A longer trend is the recorded baseline, not a
query.

## Origin load

The runtime budget answers what a browser felt. It cannot answer the other half of the 10x question:
whether the box is at 20% or 90% of what it can take. Caddy terminates TLS for every request that
reaches the origin, so its access log is that answer, and `deploy/vps/metrics.sh` reads it.

```bash
gh workflow run 'Origin metrics'                    # hourly on its own, at :23 UTC
ssh -p 2222 deploy@91.98.55.148 "metrics 24h"       # or any window: 30m, 1h, 2d
```

It prints one `key=value` per line — `requests`, `rps`, `p50_ms`, `p95_ms`, `errors_5xx` — over the
window. The read goes through the deploy key's `metrics` verb, which is one of exactly two words that
key can run (ADR-0226), so the numbers come from the box without a second credential or a shell.

One thing to read correctly: **a request served from Cloudflare's cache never reaches Caddy**, so these
are the origin's numbers, not the customers'. That is the number to scale, and a fall in `rps` next to a
flat page-view count means the edge is doing more of the work — not that fewer people came.

## Launch and tap

Web Vitals measure the page the browser rendered; they do not measure what the
instant-feel program (#486) is for: **the gap between a tap and the content that
answers it**. Three numbers carry that, measured in the client and read from one
table (#487).

| Number              | Mark pair          | Ceiling (#486 decision gate) |
| ------------------- | ------------------ | ---------------------------- |
| cold open → content | `boot` → `content` | 900 ms                       |
| warm open → content | `boot` → `content` | 150 ms                       |
| tap → paint         | `tap` → `paint`    | 50 ms                        |

**What each row means.**

- **`boot`** is the earliest client code of a launch:
  `instrumentation-client.ts`, before hydration. All durations run from
  `performance.timeOrigin`, so they include the document request a cold open
  pays.
- **`shell`** is the app chrome's first committed frame, marked once by
  `AppPerfObserver` in the root layout.
- **`content`** is owned rows painted from the Local Store, marked by the product
  dashboards (SpendTrack, HabitFlow, LinkSnap, the account's posts) and by the Quran reader
  — the surfaces ADR-0073 made cached shells.
- **`tap` → `paint`** brackets a local mutation's tap to the first frame after it
  updated the UI. Today that is the HabitFlow check-in (optimistic) and LinkSnap's
  link create (write → store subscriber → repaint); a new site is one
  `beginTap()` call.
- **cold vs warm** is the document's provenance: a reload or back/forward
  navigation is warm, and so is a document that reports `transferSize === 0`
  (Cache Storage or the HTTP cache). Everything else — including a WebView that
  reports no navigation entry — is cold. That is the split the decision gate
  budgets on: a warm open is the one that must paint in one frame.
- **platform** is `shell` (the Capacitor bridge, or the `RoyaraqamiaShell` user
  agent), `pwa` (`display-mode: standalone`) or `web`.

**How it travels.** `frontend/shared/perf-marks.ts` writes the marks with
`performance.mark`/`measure` and posts one record per launch — when the first
content surface paints — and one per local mutation's tap, to
`POST /api/app-perf`. The endpoint validates the body, applies a per-IP limit
(60/min, fail-closed) and writes two things: a single `logger.info('[app-perf]', …)`
line and one row in `public.perf_samples` (#1885, ADR-0228).
The beacon is deferred past the paint, uses `keepalive`, is skipped while
offline and is never retried — as droppable as the offline-miss beacon (ADR-0074).
The row write is droppable in the same way: a refusal is a lost sample, never a
failed request, and the row is the copy that outlives the container.
The decision and its privacy boundary are recorded in
[ADR-0075](adr/0075-launch-and-tap-timings-are-counted.md).

**What it never carries:** no URL, no path, no user, no session, no client id, no
user agent, no product name and no mutation name. The record is the platform, the
cold/warm flag and the durations; the log line is safe to grep and to keep.

**Reading it.** One command, one table (example output below):

```bash
npm run perf:field                    # public.perf_samples, last 24 hours
npm run perf:field -- --since 7d      # any window: 30m, 1h, 24h, 7d
npm run perf:field -- --file <jsonl>  # a saved log tail, not the table
```

It needs `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and
`SUPABASE_SERVICE_ROLE_KEY`; `npm run` loads `.env` when the file exists, and
`--env <file>` points at another. The read is the service role on purpose: the
table grants nothing to a client role and has no policy, because the samples are
telemetry, not a member's data.

```text
kind    platform  open  n   shell p75  content p75  paint p75
launch  shell     cold  12  812 ms     1180 ms      —
launch  shell     warm  30   96 ms      132 ms      —
tap     shell     —     41       —           —      42 ms
```

`npm run perf:field` is a nearest-rank p75 by platform (and by cold/warm for
launches). It also reads `kind: 'vitals'` rows and prints their LCP, CLS, INP and
TTFB p75, which is how the table above is now populated. `--file <path>` still
reads saved JSON lines instead of the table, for a tail that never reached it.

**Window limit.** `perf_samples` keeps 60 days, swept nightly at 03:40 UTC by
`perf-samples-sweep` — the same window the scheduler's own run log keeps, so a
perf window and the runs that collected it stay joinable for exactly as long as
both exist. Ask for anything inside that window; a longer trend belongs in the
recorded baseline below, not in a query.

### Database and origin cost

`perf_samples` is the client half of the 10x question. The other two halves are
bounded series with the same shape: a scheduled writer, a day key, 90 days of
retention and a reader that compares days (#2036, ADR-0235).

| Series              | Writer                                        | Sweep / expectation                  | Read                       |
| ------------------- | --------------------------------------------- | ------------------------------------ | -------------------------- |
| `db_query_counters` | `snapshot_db_query_samples()` at 03:35 UTC    | `db-query-samples-snapshot`, 90 days | `db_query_cost_delta(...)` |
| `origin_samples`    | `origin-metrics.yml` hourly from `metrics.sh` | `origin-samples-sweep`, 90 days      | PostgREST, service role    |
| `perf_samples`      | `POST /api/app-perf`                          | `perf-samples-sweep`, 60 days        | `npm run perf:field`       |

The query snapshot stores **the counters, not a ranking**: every query shape's
cumulative `pg_stat_statements` figures on that day, split by the role that ran
it (`db_query_counters`), with the query text in `db_query_shapes` and the two
clocks in `db_query_snapshot_days`. That is about 5,000 rows a night instead of
60, and it is what makes the window exact: day A minus day B is one subtraction
per shape. A shape that first runs today has no day-A row and is reported as
`is_new`, not dropped by a join; a shape that did not run has a window of zero
and cannot hold a slot. `pg_stat_statements_reset()` is never called.

The reader ranks the **window**, in four lenses: `total` (database time spent in
the window), `mean` (window time per call), `busy` (the same, for shapes with
more than 100 calls in the window) and `app` (only `anon`, `authenticated` and
`service_role`, which keeps realtime's WAL reader, auth's session lookups and
the scheduler's own statements out of the member-facing view). The `mean` lens
shows one-off DDL and maintenance by design — it is the honest "slowest single
statement" list; `busy` is the lens that compares one member read with another.
The `total` lens is deliberately the whole database, platform included, because
that is the number the host pays for.

`db_query_samples` is the retired lens table from #2036: it keeps its last
snapshot and is swept on the same schedule, but nothing writes it again. Its 20
rows per day were a sample, so its history cannot be turned into a window and is
not reused.

```bash
npm run perf:cost                            # day A vs day B, both series
npm run perf:cost -- --query notifications    # one named shape
npm run perf:cost -- --day-a 2026-11-22 --day-b 2026-11-29
```

The command prints the window's calls and mean from `db_query_cost_delta`, and
`new this window` where a shape has no earlier average, with the origin's
request rate, p50/p95 and memory beneath it. When a window crossed a reset, a
deallocation or a missing snapshot it withholds that row instead of quoting a
number. Both tables are service-role only, so the command needs `SUPABASE_URL`
and `SUPABASE_SERVICE_ROLE_KEY`.

**Shell boot expectation.** The signed-in shell reads `chat_unread_totals()`
and `notification_unread_count()` (both carried by `/api/me`, as `chatUnread`
and `notificationsUnread`), and `list_chat_threads()`. Both badges ride the one
boot read so root chrome opens no second authenticated round trip per document
load; a new root-layout badge joins that payload instead of starting its own
mount request, and dedicated count endpoints stay for event-driven refresh
(#2393, #2627). Both queries count unread with one set-based query over the
caller's rows and the partial `idx_chat_messages_unread (conversation_id,
created_at) WHERE deleted_at IS NULL` index, with no per-thread function call
(#2547); `notification_unread_count()` stays bounded to 100 rows. On the
`db_query_counters` snapshots their `busy` mean must stay flat as a member's
live thread count grows; a plan that calls a helper once per thread shows up as
roughly linear growth in the mean and is the regression this expectation
forbids.

A dashboard reads the same two halves from `GET /api/perf/cost?dayA=...&dayB=...`
(`query` narrows to a named shape). The route is gated by `CRON_SECRET`, returns
`{ deltas, withheld, origin }`, and carries `Cache-Control: no-store` like the
other internal reads.

**Baseline.** The baseline is this table, copied by hand from `npm run perf:field`
after a deploy. Read it, then replace the row: the ceilings in the first table do
not move, only the recorded number does. The table stays the live window; the row
here is what survives it.

| Read on    | cold open → content                                       | warm open → content                       | tap → paint      |
| ---------- | --------------------------------------------------------- | ----------------------------------------- | ---------------- |
| 2026-11-19 | 8,631 ms (shell p75, n=47)                                | 6,620 ms (shell p75, n=9)                 | not yet recorded |
| 2026-12-12 | 5,660 ms (shell p75, n=75)                                | 17,899 ms (n=5, the dwell artifact below) | not yet recorded |
| 2026-12-13 | 3,391 ms (shell p75, n=11 on 1.9.0 — see the split below) | —                                         | not yet recorded |

Read from the Render logs API over the seven days to 2026-11-19 (200 records),
aggregated with `node scripts/perf-field.mjs --file <jsonl>`. Both shell rows
breach the 900 ms / 150 ms ceilings; the web vitals in the same window are inside
theirs (LCP 1,596 ms, CLS 0.052, INP 128 ms), so this is the shell's launch path
and not the page's weight (#1639). Tap has no sample yet.

The 2026-12-12 row is the same read over the seven days to that date, from
`public.perf_samples` (`npm run perf:field -- --since 7d`): 75 cold shell
launches, p50 3,953 ms and p75 5,660 ms, with the shell's own mark at p50 556 ms —
so most of the wait is after the chrome, not in it. The warm number is not a
launch: the launch record is document-scoped, so a content surface that mounts
minutes after the document booted reports the dwell, which is what #1639's
updates say about every warm row. It predates the fixes that moved the reader's
and three products' content marks off a server reconcile (#2427, #2430), and it
predates the shell phase columns (`phase_boot_ms`, `phase_commit_ms`,
`phase_load_ms`) that let the next row be divided instead of guessed.

The 2026-12-13 row is the first one that can be divided, because 1.9.0 is the
first build that reports the shell's own phases (`boot`/`commit`/`load`, #2432).
Eleven cold launches:

| span                                    | owner                                     | p50      | p75                  |
| --------------------------------------- | ----------------------------------------- | -------- | -------------------- |
| process fork → document starts          | the shell (Android + Capacitor + WebView) | 805 ms   | 837 ms               |
| document starts → first committed frame | the WebView's fetch and parse             | 1,135 ms | 1,467 ms             |
| first frame → owned rows                | the page (hydration + Local Store read)   | 1,022 ms | 2,120 ms             |
| document starts → owned rows            | —                                         | 2,814 ms | 3,391 ms (p90 4,909) |

Ten of those launches carried the two page marks too, which divides the
after-commit span itself — 1,358 ms at p50, 1,409 at p75:

| span                                            | p50    | p75      |
| ----------------------------------------------- | ------ | -------- |
| first frame → the selected tab's chunk resolved | 384 ms | 488 ms   |
| chunk resolved → the Local Store opened         | 869 ms | 1,012 ms |
| store opened → owned rows                       | 58 ms  | —        |

So the wait is the store's own open, not the chunk and not the paint: the door
now warms the selected tab's store while its chunk is still arriving (#1639).

The same window's web platform prices `content` at p75 **481 ms** over 9,317
launches of the same documents, so the whole gap is the wrapper: 0.8 s before the
document exists and a page that pays three to four times the web's work on the
WebView's CPU. The after-commit span now carries two marks of its own — the
selected app's chunk resolving and the store opening (`phase_chunk_ms`,
`phase_store_ms`, reported by every platform) — so the next build divides it
instead of leaving it as one number. The process span is divided the same way:
`phase_webview_ms` is the moment the WebView began loading, so what follows it
is the document request rather than the app's own start. The budget is the three spans (ADR-0275) — `perf/paint-budget.json`
carries their ceilings and `npm run perf:shell` gates them — while the 900 ms
stays the design target it has always been, reported on every run and met by a
native first screen rather than by a WebView.

**Cost.** One function invocation per launch and per tap, bounded by the limiter,
and one row per kept sample in `perf_samples` (~120 bytes, 60 days) — the
controller keeps one report in ten of every kind before the log line and row. A
launch only sends when a content surface paints owned rows; a public/SEO route
sends nothing, and neither does a dashboard that never paints (that case is the
skeleton in its own state, not a sample).

### The paint gate

The field numbers above are the authority for real devices, and they cannot fail
a pull request — no table query runs in CI, and `perf_samples` is a monitoring
window, not a gate. `e2e/perf-paint.spec.ts` is the web-side gate that closes that
gap: it measures the same marks, on a build, before the change ships.

```bash
npm run perf:paint             # build, measure every budgeted surface, fail on a breach
npm run perf:paint -- --update # build, measure, then record perf/paint-baseline.json
npm run perf:paint -- --from <file>  # record from a CI artifact instead
```

The runner sets `CI=1`, which is what makes Playwright's `webServer` build and
serve a production build: the worker does not register in development, so a dev
server would answer every offline reload with nothing and fail the gate for the
wrong reason.

The `E2E: Offline` workflow runs it and uploads
`node_modules/.playwright/paint-measurements.json`, which is the file the
`--from` form takes.

**The shell is measured on a device, not in a browser.** The `shell` row in
`perf/paint-budget.json` is the one surface the Playwright runner skips: it is
the installed WebView, whose launch the web runner cannot reach. `npm run
perf:shell` drives ten cold launches on the attached reference phone, reads the
`RoyLaunch` lines the document writes, and reduces the page's `boot`, `shell`
and `content` marks to the same `boot → content` p75 the field report uses. Its
ceiling is #486's design target (900 ms), not the relaxed CI line. The
measurement itself is recorded in
[android-shell.md](mobile/android-shell.md#what-the-document-costs-under-the-skeleton).

**What each number is here.** The three marks are the ones the client writes, so
the gate asserts what `/api/app-perf` reports rather than a second definition:

- **cold** — a first visit with the network on, in a fresh context with the
  service worker blocked. The document genuinely comes over the wire, so the
  number includes the request a cold open pays.
- **warm** — an offline reload in a context the worker has taken over. This is the
  promise ADR-0073 makes, and the strictest reading of "warm".
- **tap** — one local mutation, driven by the `tap.steps` in the budget file
  (LinkSnap's link create today). A surface that declares no steps is ungated for
  that number, with the reason in `tapNote`.

**Two-sided, like every other budget here.** `perf/paint-budget.json` holds an
absolute ceiling per surface and per number, generous enough for CI noise — the
"is it broken" line — and `perf/paint-baseline.json` holds the recorded numbers
the gate compares against with a 10% tolerance (`regressionPct`) — the "did this
pull request make it worse" line. The ceilings are **not** the program's design
targets: #486's decision gate (900 ms cold, 150 ms warm, 50 ms tap) stays the
target, and the ceilings sit two to three times above it on purpose. SpendTrack's
warm ceiling is the one four-times exception, calibrated against its own measured
medians on the runner (the file's `notes` records the numbers).

**The baseline is recorded where it is enforced.** These numbers are
machine-sensitive the way `perf/baseline.json` is, so a baseline recorded on a
laptop and enforced on a GitHub runner would fail every pull request.
`E2E: Offline` therefore also runs on a schedule on `main` with `PAINT_E2E=1`,
uploads `paint-measurements.json`, and its `record-baseline` job folds that
artifact into `perf/paint-baseline.json` with `npm run perf:paint -- --from
node_modules/.playwright/paint-measurements.json` and commits the result. A
pull request only reads the floor; it never records it, and the recording job
fails when the measurement artifact is missing. The floor is the upper decile
of the last ten runner samples, whose dates stay in the file as provenance: one
run's medians move by far more than the 10% tolerance on the same runner
(SpendTrack's warm number was seen between 192 and 400 ms), so a single sample
is not a floor. A budgeted surface with no `recorded` date or no row is a
failure rather than a silent skip, so the gate cannot go back to enforcing only
its ceilings. Every later run prints the delta (`+N` or `-N`) against the
recorded number.

**Flake control, stated rather than tuned away.** The medians come from
`runs` samples with the first one always discarded (it pays the worker's install
and the store's first seed); a surface needs the signed-in test account and is
skipped — not failed — when the secrets are absent, so a fork's run gates Quran
and nothing else; and the workflow already runs `--workers=1` for its own
reasons, which is the serialisation this gate needs too.

### The cached-read revisit budget

ADR-0268 promises that a screen a device has already painted is painted from the
device, with a skeleton only when there is no copy at all. The paint gate above
measures a document launch and a local mutation; the cached-read revisit gate
measures the missing pair: **tap → cached content** for the four primary tabs
and the migrated member surfaces.

```bash
CACHED_REVISIT_E2E=1 npx playwright test e2e/cached-revisit.spec.ts --project=existing-tests --workers=1
```

The spec visits each surface, leaves it inside the same document, throttles the
connection to Slow 3G (400 ms RTT, 500 kbps) and taps back. It records two
things for every sample:

- the time from the tap to the first frame the cached content is on screen;
- whether the surface's loading skeleton appeared in any frame during that
  window.

`perf/cached-read-budget.json` holds the rows and the budget: the p95 design
target on a warm device is **100 ms**, and the CI ceiling is **250 ms** — the
same generous multiple the paint gate uses, so runner noise does not fail a
green pull request while a lost memory/snapshot tier or a reintroduced skeleton
does. The rows in the spec cover the four primary tabs (`/`, `/chats`,
`/community`, `/account`), the migrated member surfaces (`/notifications`,
`/assistant`, `/account/memory`, `/account/plan`, `/account/blocked`) and the
guest states (home strip and notifications). The signed-in rows use the shared
test account and skip when its secrets are absent.

`scripts/cached-read-budget.ts` holds the p95 and skeleton decisions and is
unit-tested without a browser. The `E2E: Offline` workflow runs the spec beside
the paint gate and uploads `cached-revisit.json` as an artifact. The gate adds no
runtime JavaScript: it reads the DOM the cached read already paints, so routes
that do not use the read cache pay nothing for it.

**Still ungated.** The `/account` views, `/scan`, and the public
snapshots (`/community`, `/rates`, `/verify`, `/u/`, `/news`) have no `content`
mark yet, so nothing measures their paint path; `docs/specs/surfaces.md` shows an
empty Paint cell for each, and `perf/surfaces.json` carries an `ungated` reason.
The account views and the fifth product's remaining routes are #493's; the public
ones arrive with #555.

## Page-level lab evidence

The paint gate measures the app's own `content` mark, which the local-store
dashboards and the server-rendered Quran reader write. The four main pages are
server-rendered or read on the client without that mark, so
`e2e/perf-pages.spec.ts` covers them instead:

```bash
npm run perf:pages
```

It builds and serves a production document, then measures `/`, the habitflow
tab, `/community`, `/community/following`, `/account`, `/notifications` and the
reader's `/quran/1` and `/quran/2` under 4x CPU throttling and a ~1.6 Mbps /
150 ms link at 390x844. LCP, CLS, long
tasks, TTFB and wire bytes are written to `node_modules/.playwright/perf-pages.json`
and printed per route. Signed-in routes use the E2E account, so the same
credentials as the paint gate are needed. This is a measurement, not a gate:
the numbers move with the runner, so compare them against a recorded run rather
than treating one sample as a regression.

## Live document weight

The static gate reads `.next/server/app/<route>.html`, which only exists for
prerendered routes. A document rendered per request — `/notifications`,
`/community`, `/u/<handle>`, `/mcp/apps` — has no such file and was invisible to
the gate while still shipping bytes to users (#1662). `/chats` and `/chats/new`
joined the priced set on 2026-12-08 when they became prerendered shells
(ADR-0244's amendment).

Per-request routes are now gated from the branch's own build too:
`perf-runtime-ci.mjs` serves the `.next` build on a loopback port and runs
`perf-baseline.mjs --live --check --origin` against that server before the
sample and runtime checks (#2248). It prices every `perf/surfaces.json` path,
so the same list the daily audit reads is held to `perf/budget.json` on every
pull request; the live audit remains the watcher for the deployed origin.
Before #2248 those routes only had live ceilings from 2026-11-22, and nine of
them had drifted past those ceilings unseen while the shared shell grew.

`npm run perf:weight:report` closes that hole. It derives the concrete path list from
`perf/surfaces.json`: every declared route is measured, and a dynamic segment
(`[username]`, `[surah]`, `[code]`) resolves through `weightSamples` in that same
file. A sample is normally one concrete path, but it can be a list: the surah
reader publishes both `/quran/1` and `/quran/2`, so the lightest and heaviest
members are priced instead of one lucky sample standing in for the pattern.
A dynamic pattern with no sample fails `check:surfaces` before the gate runs. The command fetches each document and its same-origin assets from
`PERF_ORIGIN` (default `https://royaraqamia.com`), then prices them with the
same `extractAssets`, `transferredSize` and bucket rules the build-artifact mode
uses. One verdict line per route shows the JS weight against its ceiling;
`--json` emits the full summaries. The origin is a third party, so a timed-out
request, a dropped connection, a 429 or a 5xx is retried three times with a short
backoff before a route is reported as unpriced; a definite answer such as a 404
is not retried.

Coverage is part of the check, not an afterthought: a route in the matrix that
does not appear in the output fails the command just as an uncovered `page.tsx`
fails `check:surfaces`. A route whose anonymous response redirects is priced
against the final document and the redirect is printed beside its verdict — the
bytes are real, but the ceiling has to describe what was served. The audit reads
the deployed origin, so a reduction in a pull request is reflected only after
that branch is deployed; use `perf:check` to prove a build-local win.

A sample is a promise that the gate can price the surface, so
`scripts/check-weight-samples.mjs` requests every `weightSamples` path and fails
on anything but a 200. `perf-runtime-ci.mjs` runs it against the branch's own
server in Code Quality, before the deployed origin is involved, so a new sample
is proved as a document before it ships; the daily audit runs it against the
origin after reconciling its alert, and the job goes red when a sample stopped
answering. A token surface has to name a document the repository owns: a member's
token is minted at request time, so `/cards/shared/[token]` publishes a static,
`noindex` sample page at its sample token and `perf:check` prices that page from
the build artifact (the dynamic route's ceiling covers the document the sample
draws). The next sample that needs a fixture follows the same shape rather than
pointing at a literal the route can never mint.

The origin is shared by every branch, so this measurement is a scheduled audit
and not a merge gate (#2071, ADR 0240). `.github/workflows/perf-weight-audit.yml`
runs `npm run perf:weight:report -- --json` at 04:41 UTC daily, prices each
document through `scripts/perf-weight-drift.mjs` with the same `checkBudget`
the static gate uses, writes the table to the run summary and keeps the raw
report as a 90-day artifact. A route outside its ceiling opens - or updates -
one `opencode:alert` issue; a later clean run closes it. The same workflow now
prices post-paint scripts with `scripts/perf-runtime-drift.mjs` and puts both
tables in that one issue, so a route over either budget is one finding rather
than two (#2156). `npm run perf:weight` keeps the `--check` form for a
deliberate local drill, but no required check runs it.

The ceilings for routes the live audit found over the 260 KB default were
recorded with their 2026-11-22 measurements in `perf/budget.json`. A later
hand-raise that chased a live snapshot was reverted: do not move a ceiling to
silence a daily observation, lower it as the surface is trimmed.

`/assistant` was the exception that proved the split: it was `force-dynamic`, so
the build produced no HTML and only the daily audit could price it (#2117). Its
read and guard are client-side, so the document carries no member data; after
the hub's opened panels moved behind `next/dynamic`, the page became a
prerendered shell, joined `measure`, and its ceiling was ratcheted from a build
artifact. The two measurements keep their separate jobs: the blocking gate
prices this branch's artifact, the audit watches the deployed origin.

`/chats/new` took the same road on 2026-12-09 (#2279). It is one entry with two
doors, and the assistant draft — the chats surface's Tiptap composer — was a
static import, so the document every profile's «راسلني» prefetches listed a
122.1 KB gzip editor chunk. With the draft behind `next/dynamic` the artifact
measures 261.5 KB gzip JS (from 399.9), the route joined `measure`, and its
ceiling moved down to 264; the editor is priced where it now loads, in
`perf/runtime-weight.json`.

`/chats` — the list shell — joined `measure` on 2026-12-10. It had carried a
290 KB ceiling since 2026-12-07, but no blocking gate read it from the artifact,
and the page-level chat audio player (ADR-0254) added to the shell the next day
with nothing there to notice: the artifact now prices the route at 294.7 KB gzip
JS, and the same artifact built without the change prices the same 294.7 KB. The
ceiling moves to 297 from that artifact, so the route's next growth fails a pull
request instead of waiting for the daily audit.

`/chats/[id]` is the same surface's third document and the only one with no
build HTML: the thread renders per request, so `perf:check` cannot price it. Its
`weightSamples` entry used to be `/chats/new`, a static sibling that shadows the
pattern in Next's route table, so the heaviest document the audit measured was
never priced (#1875). The sample is now a syntactically valid thread, and the
daily audit prices it against its own budget key: **488.7 KB gzip JS / 708.2 KB
total** on 2026-12-11, against the 266/560 default it had been silently over.
That is the thread's own first screen — frame, message list and composer — not
the new-chat page, so the key is its own too. The sample's own lazy chunks are
priced by `perf/runtime-weight.json`'s `/chats/[id]` row as well.

Every sample is a claim that a URL renders the pattern's document, and
`check:surfaces` now checks the claim (#1875): a `weightSamples` path that is
also a static page under the segment wins over the dynamic one in Next's route
table, so the check refuses it unless that page declares
`weight-sample: <pattern>` — the marker the `/cards/shared/<token>` sample page
carries (#2356). `resolveWeightRoutes` reports the other half: a surface whose
patterns produced no priced route, which is what a sample already claimed by a
neighbour looked like. The two samples that had been standing in for their
neighbours now price real documents: `/community/[slug]` a published post
(`/community/post-3`, 441.3 KB gzip JS / 667.5 KB total) and `/coding/[taskId]`
a concrete task id (255.7 / 467.7), each against its own key.

## Post-paint script weight

Both gates above price the document's own script list. A chunk pulled in by a
lazy import after `load` has no `<script src>` tag, so neither gate can see it.
Issue #1820 found the client error reporter doing exactly that: an idle callback
requested a 148.8 KB gzip chunk on every route, twice the largest document
chunk, and nothing in the repository failed when it doubled.

`npm run perf:runtime` closes the hole. It resolves the same concrete paths
`perf:weight` uses from `perf/surfaces.json`, loads each one in a fresh Chromium
context at 393x852 @ 2.75 with the service worker blocked and no warm cache,
waits 3.5 seconds past `load`, and records every same-origin script response
with its gzip bytes. A response whose URL is in the document's script list is
`documentJs` — the subset the other gates price; everything else is
`afterLoadJs`; `totalJs` is the sum. `--json` includes the individual URLs and
`--update` re-records the measured values without moving a ceiling. The error
reporter is recognised by matchers on the script body rather than by filename,
because its filename is a content hash that changes on every release. Every
string in a matcher must be present: the app chunk also carries the DSN,
`captureException` and `__RoyaSentry`, so those alone would misidentify it. The
matchers live in `perf/runtime-weight.json`. `--probe-error` dispatches one
synthetic error after the clean measurement (with the `/monitoring` tunnel
blocked, so no event is posted) and records the reporter's gzip bytes as
`reporterOnErrorGzipKb` — the error path is priced from the same run too.

Every surface is measured **twice**: `cold`, in a context that carries no
storage, and `returning`, in a context seeded with the artifact's `warmHint`
row. A browser that has opened the assistant once warms its panel chunk while
the page is idle (ADR-0150), so a member who uses the product downloads it on
every screen — measured at 184 KB gzip on an idle page in #1930, and 211 KB
gzip on `/` on 2026-11-28. A gate that only knew the first visit priced a state
that member is never in. `warmHint` is a top-level row every surface inherits
(`{ "localStorage": { "royaraqamia:assistant:opened": "1" } }`); a route row may
override the entries or set `warmHint: false` for a route the gate does not
price a returning reader for, and seeding is a JSON edit rather than a branch in
the runner, so a surface added to the matrix is priced without touching the
script. `returningAfterLoadGzipKb` and `warmDeltaGzipKb` record the second
column, and the ceiling applies to the worse of the two.

**Prefetch is measured, not priced (#2174).** The chrome's `<Link>` viewport
prefetch fetches the next page's chunks while this one is idle, and at the
network layer those scripts look exactly like a lazy import. The priced pass
therefore aborts every `?_rsc=` request, and a third cold pass with prefetch
enabled reports the difference as `prefetchedJs` — printed beside the columns,
recorded in the artifact, and never added to `afterLoadJs` or to the ceiling. A
ceiling now means what the section above says: the chunks this surface pulls in
for itself.

The chrome's side of that policy is one decision per link, and it is the same
decision everywhere: a chrome link asks for its destination on pointer or focus
intent and never in the viewport. The four bottom slots
(`frontend/ui/navbar/BottomTabBar.tsx`, #2174 and #2260), the brand logo
(`TopNav.tsx`) and the bell (`notification-bell.tsx`) all wait for the gesture
that is about to open them, so a guest coming from every profile page no longer
fetches the member tabs. `e2e/chrome-prefetch.spec.ts` holds that line on
`/athkar`: no `?_rsc=` request to `/account` or `/notifications`, and at most
one to `/`.

`PERF_ORIGIN` decides which build is priced. In CI `npm run perf:runtime:ci`
starts `next start` against the `.next` produced by that pull request and points
the gate at loopback, so a shared deployment cannot fail unrelated work; the
committed ceilings are ratcheted from those build measurements. The daily
`Live Weight Audit` runs the same tool without `--check` against the deployed
origin and folds its table into the single drift issue (#2156). A local
`npm run perf:runtime -- --check` without an origin override still prices the
production origin deliberately — that is a drill, not a merge gate.

The warm-up itself is gated on the connection (`frontend/ui/assistant/assistant-warm-up.ts`,
ADR-0230): `navigator.connection.saveData` or an `effectiveType` of `slow-2g`/`2g`
leaves the panel for the tap. Nothing is removed — the door still opens on one
tap — but the bytes no longer arrive before a member on a metered or very slow
connection asked for them. A Playwright spec (`e2e/assistant-warm-up.spec.ts`)
seeds the hint, stubs `navigator.connection`, and asserts the panel chunk is
absent from the network until the tap, with a fast-connection control proving
the assertion can see the chunk.

The warm-up and the render now read one predicate (#2079): `AssistantLauncher`
returns `null` where the door is not drawn, and the idle effect asks the same
`isHidden(pathname)` before it schedules anything, so `/chats` and `/auth` are
never warmed for a control that cannot open. The spec's third case seeds a
returning reader and asserts no script carrying `data-assistant-panel` is
requested on `/chats`, `/chats/00000000-0000-0000-0000-000000000000`, `/chats/new` or
`/auth/login` — the thread sample the weight gate prices included. `/chats/new` and
`/auth/login` no longer
opt out of the returning column: measured on the deployed origin on 2026-12-11
through the edge with this tool, a seeded reader requests the same 22 scripts on
`/chats/new` (150.3 KB) and 18 on `/auth/login` (7.3 KB) as a first visit, with
no panel chunk, while a `/notifications` control on the same run warms 221.0 KB.
Their rows record that returning column, so a warm-up that came back would add
about 220 KB and break the 162 KB and 19 KB ceilings — the gate now fails the
regression instead of assuming it away. The other `/auth` and `/chats` rows
still carry `warmHint: false`, because the absence spec and these two
measurements cover the shared predicate; a new hidden prefix is covered as soon
as the effect reads it.

The gate keeps its three-at-a-time pace because the committed ceilings were
recorded with it: serial visits load more lazy chunks inside the settle window
and price a surface higher without the origin getting heavier. Under
that burst the production edge can answer 503/502 with script-less error pages,
which the coverage check used to report as an unpriced route even though the
build was fine (`/hire` on the 2026-11-24 `main` push). A 5xx document is now
named in the failure and retried on a longer backoff; a script-less success
still fails with the document status in the message.

Measured on the deployed origin on 2026-11-24, before the reporter fix (gzip KB):

| Surface          | documentJs | afterLoadJs | totalJs |
| ---------------- | ---------- | ----------- | ------- |
| `/terms`         | 202.2      | 155.9       | 358.0   |
| `/`              | 253.4      | 196.2       | 449.6   |
| `/quran/1`       | 247.6      | 155.9       | 403.4   |
| `/notifications` | 285.4      | 166.4       | 451.7   |
| `/chats/new`     | 264.9      | 166.4       | 431.3   |
| `/account/links` | 367.1      | 197.6       | 564.7   |

The reporter contributed 148.8 KB to every after-load column. The fix in
`frontend/shared/sentry.ts` installs first-party `error` and `unhandledrejection`
listeners at boot and buffers the first events. On the first event it appends a
plain same-origin `<script src="/sentry-client.js">`: Turbopack emits a
`<script async>` in prerendered HTML for every reachable dynamic import, so a
lazy `import()` would have kept loading the SDK on a clean visit. The standalone
bundle is built by `scripts/build-sentry-client.mjs` in `prebuild`, esbuild
tree-shakes the unused Replay and feedback exports, and the result is about
31 KB gzip. A clean visit requests no reporter script at all. The committed
ceilings were ratcheted down in the 2026-11-28 run below, and each was then
raised to its returning column, because this gate reads the origin: a
reduction is reflected only after the branch is deployed.

Measured on the deployed origin on 2026-11-28, after the reporter fix and with
the returning reader priced (gzip KB):

| Surface          | cold  | returning |
| ---------------- | ----- | --------- |
| `/terms`         | 6.7   | 260.4     |
| `/`              | 47.2  | 258.4     |
| `/quran/1`       | 6.7   | 229.3     |
| `/notifications` | 16.8  | 210.3     |
| `/community`     | 96.5  | 296.9     |
| `/habitflow`     | 160.7 | 361.1     |
| `/news`          | 134.5 | 345.7     |
| `/notes`         | 256.6 | 335.6     |
| `/spendtrack`    | 283.5 | 483.9     |

The gap between the columns is the assistant panel: 211.2 KB on `/`, and the
same chunk on every surface whose door is drawn. `perf/runtime-weight.json`
records both columns and holds each surface to the heavier one.

## CI

The `Code Quality` workflow runs `npm run build` and then `npm run perf:check`
for the prerendered routes; that artifact-based check is the deterministic
weight gate a pull request has to pass. `npm run perf:runtime:ci` then serves
the same `.next` build on a loopback port and prices every `perf/surfaces.json`
path against `perf/budget.json` as well as running the runtime script gate
(#2248, #2156), so per-request routes are gated on the branch build instead of
drifting on the shared origin. The daily `Live Weight Audit` workflow
(#2071, ADR 0240) still measures the deployed origin and files one alert issue
on drift.

The browser step is now deterministic too. `npm run perf:runtime:ci` serves the
`.next` build above on a loopback port and runs `npm run perf:runtime -- --check`
against it (#2156, ADR 0243). A chunk pulled in after load therefore fails the
pull request that added it, not whichever branch was built while the shared
origin drifted. The daily audit prices the same surface list from the deployed
origin and records its drift in the one alert issue alongside document drift;
a clean run closes it. To move a ceiling, change `perf/budget.json` or
`perf/runtime-weight.json` in the same PR and paste the build-artifact
measurement that justifies it there.

## Rendering policy

The site ships **one flat rendering path for every device** (ADR 0004): no
backdrop filters, no live glow blurs, no always-on decorative animation. This
replaced an earlier `lite` capability check that could not cover "every device":
`navigator.deviceMemory` does not exist in Safari or Firefox, and the check
failed **open** to full effects when a signal was missing, so those engines
stayed on the expensive path no matter how slow the device was.

The line is a rule: **if a non-per-frame alternative delivers the same function,
the effect is decorative and is removed.**

- **Removed** — `backdrop-blur-*` and the `.glass*` frost, live `blur`/glow
  filters, `logo-glow`, the fixed-button backdrop blurs, always-on decorative
  motion, and `transition-all`.
- **Kept** — static depth cues (shadows, gradients), which are a one-time raster;
  and functional feedback (loading shimmer, focus rings, dialog enter/exit),
  which is transform/opacity based.

`npm run lint` enforces the strip through a local rule
(`eslint-rules/no-heavy-effects.mjs`): `transition-all`, `backdrop-blur-*` and
the removed glow utilities fail the build, so the flattening cannot leak back.

The win here is runtime — paint, compositing and battery — which this tool does
**not** measure. See Limitations.

## Limitations

- **Static mode: prerendered routes only.** `--routes` works for routes Next
  prerenders to `.next/server/app/<path>.html`. A dynamically server-rendered
  route has no such artifact; the loopback document gate in
  `perf-runtime-ci.mjs` prices those from the branch's own build server
  (#2248), while `--live` prices them from the origin. The static route list
  and the live route list are deliberately separate — `perf:check` keeps
  measuring the same build artifacts it always has.
- **Live mode: deployed bytes, anonymous visitor.** `--live` prices the origin's
  current production documents, not the pull request's unbuilt source, and does
  not sign in. A route that only renders for a signed-in member is measured as
  the login redirect that an anonymous visitor receives; its own signed-in
  bundle still needs `perf:pages` evidence.
- **Initial request only (the static and live gates).** They count the document
  plus the subresources its HTML references. Chunks pulled in later by an idle
  callback, a lazy import or hydration are invisible to those two numbers.
  `npm run perf:runtime` measures the first 3.5 seconds after load in a real
  browser, including those chunks, and splits them from the document's own
  scripts; it does not follow later navigations or signed-in sessions.
- **No module attribution.** It prices chunks, not the packages inside them. When
  a cut needs to know which dependency the bytes belong to, use
  `next experimental-analyze` and the method in
  [landing-client-js-audit.md](landing-client-js-audit.md).
- **Build artifacts, not the wire.** Sizes are read from disk. `gzip` means
  "gzip when that helps, otherwise raw"; real header/frame overhead and any CDN
  brotli are not modelled.
- **Weight, not jank.** No INP, long tasks, or frame timing. This measures bytes
  transferred, which is a different axis from the smoothness work in the
  program. The [Runtime budget](#runtime-budget) covers that axis from real-user
  data instead.
