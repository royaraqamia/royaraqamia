# The live weight check is an audit, not a gate

_Amended (2026-12-07) by [ADR 0247](0247-one-finding-issue-a-day-and-no-report-log.md):
the performance audit now files at most one finding a day and may have a clean
day with no issue. The decision here is unchanged._

Issue #2071 found that the required `Surface weight budget` step in the
`Code Quality` workflow ran `npm run perf:weight -- --live --check` against
`https://royaraqamia.com`. That document belongs to the last deployment from
`main`, not to the pull request being built. PR #2069 (the durable turn worker
fix) was blocked at 274,433 bytes gzip JS against a 274,432-byte (268 KiB)
ceiling on `/assistant`, a route the branch did not touch. The measurement
stayed after the image was published from `main`, so no branch could fix it.

The same pattern had already repeated in the ceiling comments: `/assistant`
went from 264 to 268 KB, `/` and three other runtime rows were raised on
2026-11-30 for weight their pull requests did not add, and the bot's later
re-measurement showed barely a kilobyte of headroom on the class as a whole.
Each raise recorded the drift and then made the next one more likely to block
an unrelated change.

## Decision

1. **The blocking gate is the build artifact.** `npm run perf:check` stays in
   the `Build` job and keeps pricing `perf/budget.json`'s `measure` list from
   `.next`. A per-request route can join that list only if it has a prerendered
   HTML artifact; `/assistant` is `force-dynamic`, so its ceiling remains an
   audit ceiling rather than joining a gate that cannot measure it.
2. **The live measurement runs on a schedule.** `.github/workflows/perf-weight-audit.yml`
   measures every surface from `perf/surfaces.json` at 04:41 UTC daily with
   `perf:weight:report -- --json`. `scripts/perf-weight-drift.mjs` prices the
   report with the same `checkBudget` the static gate uses, writes the table to
   the run summary, and keeps the raw report, summary and table as a 90-day
   artifact. `npm run perf:weight -- --check` remains a local drill, not a
   required check.
3. **Drift opens one issue, not one red check per pull request.** A route over
   its ceiling - or one that could not be priced - opens or updates a single
   `opencode:alert` issue with the measured numbers and the run URL. A clean
   run closes it. The origin is never inferred to be the pull request's fault.
4. **A snapshot does not ratchet a ceiling.** The 269 KB hand-raise made after
   the #2071 measurement is reverted to 268 KB: the daily audit records
   the resulting drift instead of a red check. Lower a ceiling when a trimmed
   surface's build artifact proves the new weight; raise one only with that
   evidence, in the change that adds the weight.

## Why not the alternatives

- **Keep the live gate and raise the ceiling whenever it goes red.** That is
  what produced this issue: a branch pays for shared-origin drift, and the
  recorded "headroom" becomes a target the next release consumes.
- **Skip the check on pull requests that do not touch the route.** A shared
  shell and assistant panel mean nearly every branch touches every route's
  bytes, so the file list cannot identify the author of an origin change.
- **Price the pull request's own server-rendered documents.** It would need a
  built server and a running instance for every required check, and would still
  miss documents whose bytes come from an already deployed edge. The static
  gate already answers what a branch changed.
- **Fold this into the daily `audit-performance` agent.** That audit files at
  most one evidence-backed finding a day and may have a clean day with no issue.
  A measurement that must record a number every day
  and open an alert on drift needs a deterministic job, not an LLM in the loop.

## Consequences

- The required `Code Quality` check no longer fails on deployed weight; a
  release can no longer be blocked by an origin snapshot.
- A route over budget is visible in the daily run summary, the retained
  artifact and one tracker issue, with the route and number named.
- `perf/budget.json` keeps both the static `measure` list and the live route
  ceilings, with a note saying which gate prices which. A dynamic route such as
  `/assistant` is deliberately outside the static list.
- `npm run perf:runtime -- --check` still prices the deployed origin in the
  pull-request pipeline. It is the same class of problem with its own browser
  measurement and ceilings; this decision does not move it.
