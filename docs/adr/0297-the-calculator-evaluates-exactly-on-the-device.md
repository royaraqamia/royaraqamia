# 0297. The calculator evaluates exactly on the device

## Status

Accepted (2026-12-21). Applies [ADR-0073](0073-the-product-dashboards-are-cached-shells.md)
(local-first products), [ADR-0098](0098-a-ported-component-is-a-pair.md) (one
copy source per surface) and [ADR-0281](0281-the-android-app-ships-the-bundled-web.md)
(the bundled web is the app). The work order is
[docs/specs/calculator.md](../specs/calculator.md).

## Context

The owner asked for a Calculator as a new product in the `التَّطبيقات` sheet,
held to the reliability, speed and interaction quality of the big-brand phone
calculators. The family already ships ten apps; a new one has to enter the same
catalog, homepage strip, bundled Android route list and gates, not sit on a
side page.

A calculator is where arithmetic bugs are most visible: binary floating point
turns `0.1 + 0.2` into `0.30000000000000004`, and a rounding trick that hides
one case leaks another. The percent key is the second expectation trap: members
expect `200 + 10% = 220`, not `200.1`. And a calculator's history is only useful
if tapping a row gives the same answer again after a reload.

## Decision

**«الحاسبة» is `/calculator`, an ordinary app root with exact rational
arithmetic and device-local history.**

1. **One product in the family.** It sits after «بطاقات الاستذكار» in the sheet
   and the home strip catalog (`HOME_SERVICE_ROUTES`), has its own route and
   tab, metadata, SEO entry, surface row, screen row, plan row and bundled
   Android route. It is not a tab of an existing product.
2. **Exact rationals in the browser, no dependency.** A decimal literal becomes
   an exact `n / d` with BigInt; `+`, `−`, `×`, `÷`, `%` and integer powers stay
   exact and guarded to 1,000 digits per side. Irrational functions use one
   15-significant-digit decimal path and return a rational; the display rounds
   to 12 significant digits in fixed or scientific form. Nothing new is added
   to `package.json`.
3. **Smart percent and a live editable expression.** `A + B%` and `A − B%` are
   relative to `A`; `A × B%` and `A ÷ B%` use the decimal fraction. The input is
   a real text field with a live preview, function keys wrap the trailing
   operand, and the keypad is an LTR grid inside the RTL page so the operator
   column stays under the thumb it was learned on.
4. **The device is the store.** History (at most 100 rows), the memory rational,
   the angle unit and the scientific toggle live under
   `royaraqamia:calculator:v1:<identity>` in `localStorage`. No account tables,
   no outbox, no migration. A history row records `Ans` as the exact fraction it
   held, so replay is identical; the full rational is kept for chaining, not
   the rounded display string.
5. **Standard and scientific together.** The scientific panel adds trig and
   inverse trig, DEG/RAD, logs, roots, parentheses, `x²`, `xʸ`, `π`, `e`, `n!`,
   `ANS` and memory keys. Unit and currency conversion are left out: the latter
   would depend on `/rates` freshness and belongs to a separate product.

## Considered options

- **Floating point with display rounding.** Rejected: it has fewer lines but
  fails exactness promises on large integers and chained fractions, which is
  the one thing a calculator cannot get away with.
- **A shared math library.** Rejected: a dependency adds bundle bytes, offline
  risk and a second number model to audit, for an engine small enough to own
  and test directly.
- **Account-synced history.** Rejected for v1: it needs new tables, RLS,
  outbox and guest claim for a convenience that is already useful on one
  device. The persisted shape is small and versioned so a future Local Store
  product can sync it without touching the engine or the UI.
- **A native Kotlin port.** Rejected: the bundled web is the app (ADR-0281) and
  native ports were retired (#2620); bundling the same route gives the app the
  identical calculator with no second implementation.

## Consequences

- `perf/surfaces.json` registers `calculator` with no member read and a public
  document; `e2e/calculator.spec.ts` is its behaviour spec and the route gets
  its own weight budget in `perf/budget.json`.
- History and memory are per device and per identity; signing in does not merge
  a guest's tape, and syncing across devices remains future work.
- The app bundle carries one more route document; Android gets a release note
  in the same change.
- Changing the engine's precision, the percent rule or the storage key is a
  product decision that updates this ADR and the spec, not a local tweak.
