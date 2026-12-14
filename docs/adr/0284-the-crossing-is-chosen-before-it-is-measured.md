# The crossing is chosen before it is measured

**Status:** accepted 2026-12-14. Supersedes phase 0 of [bundled-app.md](../mobile/bundled-app.md) ([#2502](https://github.com/royaraqamia/royaraqamia/issues/2502)); folds its instrument into phase 1 ([#2503](https://github.com/royaraqamia/royaraqamia/issues/2503)) and its decision into phase 6. Related: [ADR-0281](0281-the-android-app-ships-the-bundled-web.md), [ADR-0275](0275-a-shell-launch-is-three-spans.md), [ADR-0228](0228-the-perf-beacon-writes-a-row-not-only-a-line.md), [ADR-0031](0031-server-owned-constraints-stay-online-only.md)'s 2026-12-13 amendment.

## Context

Phase 0 asked for two numbers before phase 6 could be written: whether a same-WebView crossing to the live origin is worker-controlled after a cold start, and whether `https://localhost` serves with the worker attached. It also asked where those numbers come from: a reporter added to the page for the purpose, posting to `/api/app-perf`, measured against a throwaway local document.

Three things in the tree answer most of that, and a fourth decides how the answer is stored.

- **The launch is already measured, and it is not worker-controlled.** Twelve of twelve launches on the API 35 emulator reported `navigator.serviceWorker.controller === null` and `workerStart === 0` over a 28 KB transfer, while an in-page navigation in the same WebView was answered by the worker in 740 ms with 300 B ([android-shell.md](../mobile/android-shell.md), "A launch is the network's, not a cache's"). The shell's launch is always the first navigation, so a cold start's document never comes from a worker.
- **The plan already names the instrument.** "The diagnostics screen is therefore not a release nicety — it is the instrument phases 6 to 10 read, so it lands in phase 1" ([bundled-app.md](../mobile/bundled-app.md), "Evidence, with a phone and one box"). Phase 0 would build a second reporter for the same two fields, against a document that exists only to be thrown away, and the target that answers the same question arrives one phase later.
- **The bad answer changes no mechanism.** Remote classes are remote by rule, and the programme's own evidence bar requires a remote route to open "its page, or its own needs-connection state, never a blank screen". A crossing that is not worker-controlled therefore costs those routes a cache. It does not cost the app a mechanism, a route list or a redesign — the plan is already written for the worse of the two answers.
- **The beacon's contract has a privacy promise.** The launch report "carries three durations and nothing that could name a person, a page or a session" (`shared/contracts/app-perf.ts`). A crossing's origin is a page class, and it would sit in a permanent table; the decision "this document came from the bundle or the site" is a boolean.

And the scarcer resource here is the owner's, not the agent's: the programme's gates run on a phone the owner holds, so every measurement is their pass. Spending one on a question whose conservative answer is already the design — before the target exists that would report it for free — is the wrong order.

## Decision

**Phase 6 assumes a crossing is not worker-controlled, and the screen phase 1 builds reports whether that assumption holds.**

1. **No second instrument.** The two fields ride the launch report phase 1 already ships: `workerStart` (the navigation entry's, `0` meaning unchecked) and `localOrigin` (the document came from `https://localhost`, not the site). Both optional on `AppPerfLaunchReportSchema`, both nullable columns on `perf_samples`.
2. **No origin string in the contract.** The boolean is what phase 6 reads, and no hostname enters the payload or the table.
3. **Phase 6 is written now, on that assumption.** A crossing is a full document navigation in the same WebView: it keeps the cookie jar, the storage and the scroll position, and it is treated as unserved by the worker. Back lands on the bundled route ([ADR-0270](0270-a-destination-returns-to-the-spot-it-was-left.md)'s records); an owned link opens locally; a remote route paints its needs-connection state rather than a blank screen.
4. **`https://localhost`'s worker is an asset question, not a crossing question.** Whether the bundle's own origin registers a worker decides whether its assets can be cached by one; the APK already holds them, so the answer refines phase 9's bundle channel and does not gate phase 6.
5. **A later "controlled" reading is an upgrade, not a re-decision.** If the diagnostics report shows a crossing arriving worker-controlled, remote routes gain a cache and a faster paint. Nothing in phase 6's shape changes.

## Considered options

- **Build phase 0 as written.** Rejected: a second beacon, a second contract field set, a migration and a second phone pass, to answer a question phase 1's diagnostics screen answers about the target itself.
- **Store the crossing origin as a string.** Rejected: the contract promises no page-identifying data, and the decision is a boolean. A named origin in a permanent table is how a duration table becomes a page-history table.
- **Gate phase 6 on the measurement.** Rejected: the measurement's unfavourable answer is the design's default, so the gate is a delay, not a decision.
- **Measure with a throwaway document and a screenshot.** Rejected as unnecessary: the site's own page already reports its navigation entry through the beacon that exists, and the bundled document reports it in phase 1 when there is a document to report from.

## Consequences

- [#2502](https://github.com/royaraqamia/royaraqamia/issues/2502) closes as superseded by [#2503](https://github.com/royaraqamia/royaraqamia/issues/2503); the programme is 50 agent-days, and its owner-time gates are phases 6, 7 and 10.
- Phase 1 owes two nullable columns and two optional contract fields, plus the diagnostics screen row that shows them beside the launch spans.
- Phase 6 is written without its gate waiting on a number, and its evidence (the diagnostics report read on the box) is the same report phases 7 to 10 already use.
- The launch report grows by a duration and a boolean; ADR-0275's phase set is unchanged.

## What this does not decide

- **The bundle's own worker.** Whether `https://localhost` registers one, and what it caches, is phase 9's channel question.
- **A worker-served remote mode.** If a crossing proves controlled, giving remote routes a deliberate offline mode is a later opt-in with its own evidence, not this programme's default.
- **The columns' names.** The migration that adds them is phase 1's to write.
