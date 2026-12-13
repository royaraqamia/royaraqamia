# A port is switched on by two measurements

> Amended by [ADR-0119](0119-a-gate-measures-states-not-screens.md): a surface is measured state by
> state, and every state it declares must have its pair before the surface is switched on. The two
> measurements below are unchanged; they are now taken per state.

[#872](https://github.com/royaraqamia/royaraqamia/issues/872) switched every native port off, because
the app was drawing a second design: a services sheet that filled the screen where the page stops at
85dvh, rows without the site's per-row grips, a bare Material card where the page has its glass one.
[ADR-0117](0117-the-document-is-the-app-until-a-port-is-the-same-screen.md) says a port returns when
it "is the same screen", and left that as a judgement. This makes it a measurement.

## The decision

- **Two measurements, because they fail differently.** The _layout contract_ records every named
  element's box and the properties that make it what it is, from the page at the app's viewport and
  from the composed screen; it fails by name and by number ("`services-sheet.maxHeight` is 852 in the
  app and 723 on the page"). The _raster_ diffs the two captures pixel for pixel and fails by share.
  The first is actionable, the second catches what a box cannot express.
- **The evidence is committed, and the gate reads it.** `docs/mobile/visual-gate.json` names the
  gated surfaces, their routes, contracts and tolerances; `e2e/__visual__/<surface>/` holds the four
  files (`web.json`, `app.json`, `web.png`, `app.png`). `check:visual` refuses a surface switched on
  in `docs/mobile/screens.json` without a pair that compares, and refuses half a pair as worse than
  none — it looks like evidence and cannot be compared.
- **One viewport, because the measurement is the viewport.** 393 x 852 CSS px at DPR 2.75, Arabic,
  dark, reduced motion. Playwright's `visual-gate` project and the app's Robolectric test compose at
  that size; a second project at another width would record a different page.
- **The tolerances are the surface's, and they are small.** `pixels` is a share of the capture (at
  most 5%, and a surface should ask for far less), `length` is CSS-pixel drift per box (0.5 by
  default). A tolerance wide enough to pass anything is refused, which is what stops the gate from
  becoming the opinion it replaces.
- **The contract is the target list, not the whole screen.** It names the boxes that carry the design
  decisions — the sheet's height, the row's grip, the card's radius and type step. A surface whose
  contract lists one element is a surface that will pass while looking wrong, so the contract is
  reviewed as part of the port.
- **Recording is a command, not a habit.** `npm run visual:capture` records the page side; the app's
  test writes the other pair. Re-recording after an intended design change is a reviewed diff, like
  `npm run visual:baseline` ([ADR-0096](0096-the-visual-baseline-is-values-not-pixels.md)).

## What this costs

- **A recording needs a running site with a session.** The page capture is a real navigation with the
  fixture account, so a surface behind auth needs the e2e user and data the other specs already
  assume. A surface whose data changes per run (a timestamp, a counter) records unstable values: the
  contract has to name the parts that are the design, not the parts that are the data.
- **The raster is never zero.** Chromium and Skia rasterise the same glyph differently, `backdrop-filter`
  glass has no Compose equivalent, and a CSS shadow's last pixels do not match a Compose one's. That is
  why `pixels` exists; a surface that cannot get under it is a surface that should stay the document,
  and ADR-0117 already makes that a working state rather than a failure.
- **Motion is not covered.** A still frame says nothing about a transition, a scroll behaviour, a
  gesture. Those stay a review item, named in `docs/mobile/two-clients.md`.
- **It cannot make a port exact; it can only refuse an inexact one.** The app still draws with
  Compose. If a surface needs to be pixel-identical _and_ interactive, the answer remains the document.

## Why not the alternatives

- **A pixel diff alone.** It says "37% of pixels differ" and nothing about which box moved. The
  failure that produced #872 — a sheet that fills the screen — is a contract failure, and the report
  should say so.
- **The recipe comparison that already exists.** `e2e/plan-card-recipe.spec.ts` proves the browser
  paints the recipe the app also reads. It cannot see layout: the recipe has no idea how tall a sheet
  is on a 852px-tall screen.
- **A human comparing two phones.** It is what shipped 1.1.0, and it is not evidence anyone else can
  re-run.

## Amendment: the frame is gated by its contract (#902)

The gate gated screens, and the shell's chrome was not one of them. `/verify` is the case that
showed it: the page wears no bar, and the app drew a 64dp one around it - a difference nothing
measured, because every capture was the screen's content. The chrome - the top bar and the tab bar -
is now a `frame` entry in `docs/mobile/visual-gate.json`.

It is not a surface, because `perf/surfaces.json` gives every route exactly one owner and the chrome
owns none: a row for it would claim `/`, `/community` and `/account` a second time, which
`check:surfaces` refuses, and `docs/mobile/screens.json` would need a Kotlin screen that routes
nowhere. So the frame is recorded once, on `/`, and its evidence lives in
`e2e/__visual__/chrome/at-rest/`, beside the states of every other surface.

**It is measured by its contract, and says so.** The site's bars are glass over the page's own
content (`bg-neutral-950/40` with `backdrop-filter`), and the account tab carries the member's
floating avatar over it, so a capture of the frame is a capture of the hero and of whoever is signed
in - not of the chrome. A baseline wide enough to pass that would pass a different bar. The entry
therefore declares `"raster": "none"` and a `why`, which `check:visual` requires: the reason cannot
be silently dropped, and a frame that does claim a raster is measured exactly like a surface - a
baseline, or it does not pass.

What this costs: a whole-window capture of a native screen on a _primary_ route still cannot pass,
because the frame's pixels belong to the page's content; its content-only capture stays. A secondary
route has no bar at all (#913), and that is where a screen can be captured whole.

## Amendment: motion is a decision in the contract (#903)

A still frame still cannot show a transition, a scroll behaviour or a gesture, so the gate still does
not measure motion. What it now requires is that the decision is written down: every contract in
`shared/visual` (a surface, or the frame) carries a `motion` section beside its `states`, and
`check:visual` refuses a contract whose section is missing, naming the file.

The section is `{ "notes": "...", "entries": [...] }`. `notes` says what the surface's motion is, or
why it has none. Each entry is `{ "element"?: "...", "gesture": "...", "moves": "...", "same": "..." }`:
`gesture` is what starts the movement, `moves` is what changes, and `same` is what "the same" means for
the two clients; `element` names the box the movement belongs to when it has one. The gate checks the
shape, not the movement itself, so the entries are compared by hand against the page in the backfill
(#970). The notes carry the surface-level decision now; the backfill adds the per-movement entries.

This is the rule first, deliberately: a rule added after the backfill is a rule nobody can be held
to. Every surface that already carries a contract carries the section now, and the backfill fills it
one surface per change.

## Amendment: a surface that will never have a port is reviewed, not gated (#1520)

The evidence is a pair because the app is the second renderer of the same screen. A surface that is
the document has no second renderer, and `docs/mobile/parity-plan.json` says some never will
(`account-posts` is `document`, by ADR-0178), so there is nothing to pair the page against. #1520
asked for a contract anyway: that page is the densest in the account area, and a regression there had
no measurement at all.

The contract is kept and the gate is not. Two substitutes were refused:

- **The page against its own last recording.** It needs a browser, a signed-in fixture and a seeded
  row on the pull request, either in the required path or in a path-filtered job that reports no check
  when nothing matches — the two shapes `visual-baseline.yml` and `e2e-offline.yml` are both kept out
  of. It would also make "gated" mean two different things in one file.
- **A picture compared across machines.** ADR-0096 already refuses that: a baseline recorded on Linux
  CI cannot be re-recorded on a developer's Windows machine, so it is a number nobody can regenerate
  locally.

So for a document surface the contract is a reviewed target list: the boxes, their properties and the
motion are written down, `data-visual` names make them selectable, and a reviewer diffs the intent
against the page. What holds it in place is structural rather than visual — `check:visual` refuses a
contract that names no screen in `docs/mobile/screens.json`, and the page's own tests refuse a
contract selector that no longer resolves to an element.

The pair applies unchanged the day the surface gets a port, and this amendment is what reopens then.
It also reopens if a defect slips through twice that the contract's boxes would have caught.

## Amendment (2026-12-13): no port is switched on

[ADR-0281](0281-the-android-app-ships-the-bundled-web.md) makes the app the site's own components,
compiled a second time, and switches no port on. The gate is not repealed: `docs/mobile/screens.json`
still describes 26 compiled ports, `check:visual` still refuses a switched-on row without a pair, and
the committed evidence stays as the record of what was measured.

What changes is scope. A port is measured when one is switched on, and this shape never switches one
on, so the app is not gated by a comparison — there is no second renderer to compare against. The
day a port is switched on again, this amendment reopens and the pair is required as written.
