# 0231. The shell stylesheet is priced on its own, and its sources are checked

## Status

Accepted (2026-11-28). Extends the per-surface split in ADR-0113 / issue #497 and the layer rule
in ADR-0132. Closes issue #1931.

## Context

The split gave every route its own stylesheet, but one term stayed invisible: the shell
(`app/global.css`, loaded by the root layout on every route). Measured on the live origin on
2026-11-27 it was 244,655 B — 68% of the 350 KB `cssRawKb` ceiling — and 80-85% of its 2,260 rules
matched nothing on the routes the audit walked. Four launch routes sat within 6% of the ceiling
(`/chats/new` at 347 KB, `/notifications` at 339 KB), so the next component added anywhere was
priced as "a route at 98% of its budget" with no number naming the shell as the cause.

Two defects kept the shell larger than the layout it describes:

- `app/global.css` named whole directories, and Tailwind compiles a named directory whole. The
  Recitation was the clear case: the player bar is chrome on every route, but the reader's 27 other
  files were compiled into the shell too.
- Two surfaces named sources the shell already names (`frontend/ui/shared` in `/chats` and
  `/notifications`; `frontend/ui/navbar` and `frontend/ui/apps` in `/mcp`). Each independent
  Tailwind compilation emitted those utilities again, so the route paid for them twice — the shell's
  chunk and the surface's.

Raising `cssRawKb` clears one route for a week and removes the only signal the split produced.
Deleting a directory from the shell strips the chrome's utilities from every route that draws it
(the failure ADR-0132 exists to prevent).

## Decision

1. **The shell has its own measurement and ceiling.** `perf-baseline.mjs` reads
   `entryCSSFiles["[project]/app/layout"]` from the build's `page_client-reference-manifest.js` —
   the only artifact that names the layout's own stylesheets apart from a page's — and prices those
   chunks as `shell`. `npm run perf:check` prints the shell's raw and gzip bytes beside each route's
   total, and `perf/budget.json` holds a `shell` row (`cssRawKb`, `cssGzipKb`) that fails on its own
   growth. The live gate cannot read a manifest from the origin, so the shell ceiling is enforced by
   the build gate; the live report says so instead of pretending to check it.

2. **A shell source is a source the layout draws.** `npm run check:layers` now follows imports from
   `app/layout.tsx` and fails a shell `@source` whose directory no reachable component imports, or
   whose path a surface entry also names. A directory stays in the shell when the chrome draws part
   of it (the navbar, the primitives, `frontend/ui/shared`); the quran reader moved to
   `app/quran/app.css`, which is the entry that draws it, and the shell lists the player bar's four
   files instead.

3. **Duplicates are removed, not budgeted.** The `frontend/ui/shared` source left the chats and
   notifications entries and `frontend/ui/navbar` / `frontend/ui/apps` / the connected-apps view
   left the MCP entry. Their classes still arrive from the shell, which is loaded first on every
   route, so nothing is lost; the route stops paying for them twice. `/chats/new` measured 347.0 KB
   raw before the change and 282.3 KB after it, with no surface boundary re-cut. Reachability found
   one source the audit had assumed was surface-only: the connected-apps view is drawn by the
   services sheet's inbound tab on every route, so it stays in the shell and `/mcp` stops naming it.

## Consequences

- A route's CSS total and the shell's share are separate numbers in `perf:check`, so shell growth
  fails as "the shell grew" instead of as four routes near a ceiling at once.
- `default.cssRawKb` ratchets 350 → 340 on the measured `/habitflow` (336.8 KB after the slim
  shell), and the shell carries its own 242 KB ceiling.
- The check makes adding a directory to the shell a decision with a number and a reachability proof
  attached. It cannot prove a _reachable_ file's utilities are all listed, and it does not try: a
  directory is accepted when any file in it is reachable, which is the granularity the entry uses.
- `/chats/new` carries a temporary `cssRawKb` override at today's origin measurement (347 KB): the
  live gate reads the deployed origin, so it cannot see the branch's slimmer chunk until the change
  is deployed. Drop the override with the next ratchet.
- The shell still compiles whole shared directories (`primitives`, `shared`, `navbar`, `apps`) because
  every surface renders them and the shell is their one owner. Narrowing those is a surface-boundary
  change (#497) and deliberately out of scope here.
