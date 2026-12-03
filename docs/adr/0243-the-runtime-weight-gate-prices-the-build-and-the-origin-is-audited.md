# The runtime weight gate prices the build; the origin is audited

Issue #2156 found two alerts for the same fact: `/chats/new` was 389.3 KB gzip
JS against a 266 KB ceiling in `perf/budget.json`, and 34.1 KB of post-paint
scripts against an 18 KB ceiling in `perf/runtime-weight.json`. Both numbers
came from `https://royaraqamia.com`, the last deployment from `main`. The first
was already a scheduled audit (#2071, ADR 0240); the second still failed the
`Code Quality` build of every branch, including one that had already trimmed
the surface in its own artifact. Raising either ceiling to meet a deployed
snapshot would have turned drift into a target.

## Decision

1. **CI prices this commit's build.** `npm run perf:runtime:ci` serves the
   `.next` directory produced by `npm run build` on a loopback port and runs
   `npm run perf:runtime -- --check` against it. A lazy chunk fetched after
   load now fails the pull request that added it, and nothing else. Ceilings in
   `perf/runtime-weight.json` move from build-artifact measurements recorded in
   the same change.
2. **The deployed origin is measured once a day.** `.github/workflows/perf-weight-audit.yml`
   runs the same browser tool without `--check` against the production origin.
   `scripts/perf-runtime-drift.mjs` prices the report with `checkRuntimeBudget`
   from the gate itself, so a ceiling means the same thing in both places.
3. **One issue for both budgets.** Document drift and post-paint drift are
   folded into the single `opencode:alert` issue; a later clean run closes it.
   The bot matches the old issue title once so the alert from the day of the
   drift is reconciled rather than duplicated.
4. **The ceiling is not the fix for a heavy surface.** `/chats/new` carried the
   thread's full composer on its empty draft screen even though the first
   message is text only (ADR 0242). The draft now uses a text-only field, and
   the build artifact dropped from 388.5 KB to 253.9 KB gzip JS: the document
   ceiling stayed at 266 KB. Three runtime ceilings were ratcheted from their
   build measurements (the guest prompt's own chunk, and the returning
   reader's assistant warm-up) with the number and the reason in the file.

## Why not the alternatives

- **Keep reading the origin in CI and ratchet when it goes red.** That is the
  loop ADR 0240 already closed for documents: a shared snapshot blocks work
  that did not cause it, and each recorded raise makes the next one likelier.
- **Raise a ceiling from the audit snapshot.** It records drift as if it were a
  target. Only a build artifact proves what a change costs, and only that
  evidence moves a ceiling.
- **Drop the runtime gate entirely.** The static gate cannot see a chunk pulled
  in by an idle callback; #1820 found a 148.8 KB reporter that way. The gate is
  kept, but its subject is the commit under test.

## Consequences

- `npm run perf:runtime` still defaults to the production origin for local
  drills; only `perf:runtime:ci` changes the origin, and only inside CI.
- The daily audit installs Node dependencies and Chromium to run the browser
  measurement; its verdict is a finding, never a required check.
- A deployed reduction is reflected in the alert issue only after the image is
  published. The branch that trims it is green before that, from its own
  artifact, and the bot closes the issue on the first clean daily run.
