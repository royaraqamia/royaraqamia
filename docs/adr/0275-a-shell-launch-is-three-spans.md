# 0275 A shell launch is three spans, not one budget

Date: 2026-12-13

## Context

#486 set one number for the installed app's launch: 900 ms cold from open to
content, 150 ms warm. #1639 pursued it for two years of issue time and could not
attribute the missing seconds, because the field record carried one total and the
page's two marks both started after the document existed.

1.9.0 is the first build that reports the shell's own phases (#2432): the process
fork, the document's `timeOrigin`, its first committed frame, and `load`. Eleven
cold launches on that build divide the launch for the first time:

| span                                    | p50      | p75      |
| --------------------------------------- | -------- | -------- |
| process fork → document starts          | 805 ms   | 837 ms   |
| document starts → first committed frame | 1,135 ms | 1,467 ms |
| first frame → owned rows                | 1,022 ms | 2,120 ms |
| document starts → owned rows            | 2,814 ms | 3,391 ms |

The web platform, the same documents, the same window: `content` p75 481 ms over
9,317 launches. So the shell's total is not the page's weight — 0.8 s of it
happens before any page code runs, and the page's own work costs three to four
times the web's on the WebView's CPU.

A single 900 ms ceiling over that sum cannot be met and, worse, cannot be
improved: a change that removes 400 ms from hydration is indistinguishable from
one that removes 400 ms from process start, and neither is distinguishable from a
slow phone.

## Decision

- **The shell's launch budget is three spans, each with one owner.** Process
  (the shell: Android, Capacitor, WebView creation), document (the WebView's
  fetch, parse and first paint), and after-commit (the page: hydration and the
  Local Store read).
- **`perf/paint-budget.json` carries their ceilings** — 1,100 ms, 1,800 ms and
  2,600 ms — from the p75 above plus the usual small headroom, and
  `npm run perf:shell` fails on a span instead of on the sum, naming the span.
- **The 900 ms stays the design target and is reported, never gated.** Every
  run prints the cold total against it. It is the number a native first screen
  can meet, not one a WebView can: 0.84 s of it is the process before the
  document exists.
- **The design targets to ratchet towards**: process ≤ 600 ms, document
  ≤ 1,000 ms, after-commit ≤ 400 ms — the last one being the web's own cost on
  a slower CPU, and the only span the page owns.
- **The after-commit span carries two sub-marks of its own.** `chunkMs` (the
  selected app's surface chunk resolved) and `storeMs` (the Local Store opened)
  are reported by every platform, so the split between the chunk and the store
  is a field number rather than a guess. They arrive from the web too, which is
  what makes the shell's after-commit span comparable to the web's.
- **The selected tab's store opens while its chunk arrives.** Ten launches with
  the two sub-marks put 869 ms of the after-commit span in the Local Store's
  open, 384 ms in the chunk and 58 ms in the paint after it. The door knows which
  tab it will draw before the surface mounts, and the shared connection keeps
  what it opens, so the surface's own open finds it there instead of paying for
  it again.
- **The process span is divided too.** `webViewMs` (the process fork → the
  WebView began loading the document) splits the shell's 0.84 s into the app's
  own start and the document request. Without it, "process" is Android start-up
  _and_ first byte, and the two want opposite fixes: a warm WebView versus a
  faster document path.
- **The field is the record.** The three spans are written on every launch
  (`phase_boot_ms`, `phase_commit_ms`, `phase_load_ms`), so the next change is
  priced by the span it touches rather than by a total.

## Alternatives rejected

- **Raise the 900 ms ceiling.** The table goes green and the app is exactly as
  slow. The spans make that impossible to hide.
- **Shave the page's bytes to reach 900 ms.** The web is inside every ceiling on
  the same documents; the missing seconds are the wrapper's. Spending the page's
  budget on Android's start-up fixes nothing and costs everyone else.
- **Measure the launch from the document's first frame.** It would make the
  number look like the web's by hiding 0.84 s the member waits through.
- **Port the shell natively now.** Native UI is dormant under the WebView-only
  launch scope (`.github/work-priorities.json`); the 900 ms target is the
  argument for a native first screen, not a reason to reopen the port here.

## Consequences

- A regression in process start, document paint or hydration fails a device run
  against its own line, and the field report says which one moved.
- The after-commit span is the highest-return work available without native code:
  ~1–2 s at p50–p75 against the web's 481 ms for the whole launch.
- The process span has a floor around 0.8 s on the reference phone; a warm
  WebView across launches is the only lever, and it is a shell change.
- If native surfaces return, this ADR's span ceilings stay meaningful for the
  document inside the app, and the 900 ms moves to the native screen it was
  always about.
- The shell's interface is installed after Capacitor has started the load, so
  the page's first `boot` and the WebView's `onPageStarted` are both earlier than
  it: the page re-sends its zero point with the record, and the activity replays
  the callback it kept — and it keeps it from a listener added to Capacitor's
  builder before `super.onCreate`, because a listener added afterwards never
  hears the launch document at all. Without that, a launch from the field
  reported `chunk`/`store` and no shell half.
- A page that asks for its phases after the WebView has moved to another
  document gets none, and its launch reports the total without the split. That
  is deliberate: eleven launches from 1.9.0 showed one span of −569 ms and one
  "process" span of 111 s, both from pairing one document's boot with another's
  callback. A missing split is honest; a wrong one is worse than none.
