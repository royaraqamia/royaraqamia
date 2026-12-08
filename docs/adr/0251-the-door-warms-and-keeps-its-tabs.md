# 0251. The door warms and keeps its tabs

## Status

Accepted (2026-12-08). Applies [ADR-0151](0151-a-tab-is-a-state-not-a-route.md),
amends [ADR-0156](0156-an-app-root-is-a-tab.md), and sequences the idle spend
of [ADR-0150](0150-the-assistant-panel-paints-its-cache.md) and
[ADR-0230](0230-the-performance-budget-prices-a-returning-reader.md) on `/`.

## Context

The door draws each app's surface as its own lazy chunk with `ssr: false`, so
the first tap on a tab cost a chunk request before the app could mount, then the
surface's own read. That is the right shape for a page that ships one picker
rather than nine apps, but it made a tab a cold start every time:

- The surface was unmounted by the next selection, so going back re-fetched the
  chunk (cached, but a mount) and re-ran the read. `RatesSurface`,
  `AthkarSurface` and `QuranSurface` all begin at `loading`, so every return
  showed the shaped skeleton again and whatever the member had opened, typed or
  filtered was gone.
- Nothing in the strip was prepared ahead of a tap. The one idle download on
  the page was the assistant panel's returning-reader warm-up — about 211 KB
  gzip on `/` (ADR-0230) — so the bytes that arrived unasked were the ones the
  member had not asked for, and they raced the ones that a tap would need.
- A tap also called `router.replace('?tab=/…')`. The address is a view of this
  document, not another document (ADR-0156), so the navigation fetched the
  door's own RSC payload again and remounted the surface it was naming.

## Decision

1. **Every tab the door has drawn stays mounted.** The drawn surfaces are kept
   in selection order; the ones not on screen are `hidden` and `inert`. A
   return is a style change: no chunk, no mount, no read, and the app's own
   state — an open note, a search, a dashboard's day — is still there.
2. **The door prepares the tab beside the one on screen, not the strip.** When
   a selection settles, the chunks of its two neighbours enter a serial,
   deduplicated queue. Tapping through the strip therefore converges on a warm
   door one neighbour at a time, and the whole strip is never downloaded up
   front: HabitFlow and SpendTrack are heavy, and a member who came back for the
   Quran should not pay for them.
3. **Intent warms too.** A pointer entering or pressing a pill, and a pill
   receiving focus, starts that tab's chunk. Hover and keyboard navigation are
   free signals that the tap is coming.
4. **The remembered tab starts before the strip's read answers.** A bare `/`
   is about to draw the remembered tab, and the account read is a round trip the
   chunk does not have to sit behind. The chunk starts at mount; the strip's
   answer decides whether it is drawn.
5. **The assistant's warm-up goes second on the door.** `doorIdleBudget` is
   settled when the door's queue is empty, or immediately when there is nothing
   to warm; the launcher waits for it on `/`, with a four-second ceiling so a
   door that never marks cannot strand the panel. Every other route warms the
   panel exactly as before.
6. **A selection writes the address with the native History API.**
   `replaceSearch` replaces `router.replace`: the URL keeps the entry the member
   is on, names the tab on screen, and does not fetch or remount anything. The
   query is `homeTabHref` minus its path, so the catalog still spells the
   address once. This is the same rule the filters already follow
   (`frontend/shared/replace-search.ts`, ADR-0147).
7. **A metered or very slow connection pays for none of it.** The same
   `saveData`/`2g` gate as the assistant warm-up (ADR-0230) skips every
   prefetch; a tap still loads the tab.

## Why not the alternatives

- **Warm all nine chunks.** The measured surfaces are not equal — the route
  weights show HabitFlow at ~345 KB gzip of JS against ~200 KB for the shell —
  and a strip of nine would spend the assistant's warm-up several times over on
  apps the member did not open. Neighbours plus intent is bounded by what the
  member actually reaches for.
- **Unmount the hidden tabs again after a while (an LRU).** It reintroduces the
  loading state the decision exists to remove, for a memory bound the catalog
  already supplies: nine apps is the ceiling, not a growing list.
- **Keep the router navigation and accept the refetch.** It is a second copy of
  the same document, a remount of the surface the member is looking at, and a
  Back entry that no longer means "leave the door" — the three things ADR-0156
  was trying to avoid.
- **Drop the assistant's warm-up on `/` instead of sequencing it.** The panel
  would then be a 211 KB wait on its own tap. Sequencing keeps both: the tab
  the member is looking at first, the panel still ready before it is opened.

## Consequences

- Memory grows with the number of tabs the member has opened in this visit,
  bounded by the nine-app catalog. None of the nine polls on a timer; the
  surfaces' observers and timeouts are the ones their routes already own.
- A hidden surface is out of the accessibility tree and the tab order
  (`hidden` + `inert`), so the strip is still the only control a keyboard meets.
- The e2e suite pins the contract: a tab that has been drawn keeps its node and
  shows no `aria-busy` skeleton when the member returns to it
  (`e2e/home-apps.spec.ts`).
- The runtime weight gate seeds no app list, so its `/` row still measures the
  empty state; a member's neighbour warm is bounded to two chunks and skipped on
  a metered connection rather than paid by every visitor.

## Related

- [ADR-0146](0146-the-homepage-is-the-app-door.md) — the door itself.
- [ADR-0151](0151-a-tab-is-a-state-not-a-route.md) — a tab is state.
- [ADR-0156](0156-an-app-root-is-a-tab.md) — the tab's address; its
  `router.replace` is amended here.
- [ADR-0150](0150-the-assistant-panel-paints-its-cache.md) and
  [ADR-0230](0230-the-performance-budget-prices-a-returning-reader.md) — the
  warm-up this decision schedules behind the door.
