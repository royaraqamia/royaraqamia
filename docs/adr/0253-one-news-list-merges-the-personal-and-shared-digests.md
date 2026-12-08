# 0253. One news list merges the personal and shared digests

## Status

Accepted.

## Context

`/news` has two digests. ADR-0079 made a reader's own digest a rewrite of the
shared candidate list and had the page show it by default, "with a link to the
shared digest for the same day". ADR-0131 removed the opt-in switch but kept the
board's two faces: `?view=mine` (the reader's digest when it exists) and
`?view=public` (the shared one), plus a badge, a link and an own-sources notice
above the list.

That is one list of stories behind two views, and the switch is the only way to
see the other half. A reader who follows both their own feeds and the catalogue
has to toggle to read the morning, and the two tabs disagree about which stories
are on the page. The product now wants one list: the reader's own stories first,
the shared digest's remainder after, with no switch.

The merge has to survive four constraints the two views already encode:

- The shared digest is narrowed to the reader's saved source selection
  (ADR-0077), with a three-story floor. "Global" means the shared digest, not an
  unfiltered one.
- A personal answer is reader-scoped and must never be cached for another
  account on the same device (ADR-0079). The public snapshot store happens to
  keep the last digest a reader saw; it must not keep theirs.
- A digest is capped by the plan's `news.story.cards`, one page allowance
  (ADR-0093), not one entitlement per digest.
- The Android screen is an enabled port of the page (ADR-0118), drawing the same
  copy from `shared/copy/news-digest.json` (ADR-0098).

## Decision

**`/news` draws one list.** The loader merges, in this order:

1. the personal digest's stories, in their digest order;
2. the shared digest's stories that are not already present.

Two stories are the same story when their `sourceUrl` matches after trimming and
ignoring the fragment; both digests derive from the same candidate list, so the
same article carries the same URL, and the fragment never names a different
article. The personal copy wins the duplicate. The merged day keeps the shared
digest's identity (date, title, lede, publishedAt), reports the merged
`storyCount`, and renumbers positions from zero. When the shared digest has no
day but a personal digest exists, the personal digest is the day.

The shared half stays narrowed by the reader's selection, exactly as the public
view was. A search is still the retained month as published and skips the
personal read (ADR-0079), so a search board is never merged.

**The view concept is deleted, not hidden.** `?view` is ignored, generated
links stop carrying it, and `NewsView`, `newsViewFrom`, the `view` argument of
`loadNewsBoard` and the Android repository's `VIEW_MINE`/`VIEW_PUBLIC` go. An
old shared link lands on the unified list; there is no redirect, so the
prerendered shell stays prerendered and one address keeps one cache entry.

**The personal chrome is removed.** The badge, the "show the public digest"
link and the "nothing from your sources today" notice are gone, along with
`NewsPersonalView`, `NewsOwnSources` and the own-source count. The account page
is still where a reader manages sources.

**The cache rule is structural.** `NewsBoard` gains `readerScoped` (true when
the answer contains personal rows or is narrowed by the reader's selection) and
`sharedDay` (the shared digest a merged answer was built from, present only when
nothing narrowed it). A merged answer is `no-store`, as any reader-scoped answer
already was. The client records `sharedDay` when it is present, otherwise
records `day` only when the answer is not `readerScoped` and the response is
cacheable. The Android snapshot applies the same rule: it stores `sharedDay` and
never a merged board. Offline therefore paints the public list, marked stale,
with filters disabled — the ADR-0079 rule, now with a useful public fallback
because no public-only visit produces the snapshot any more.

**The plan cap applies once**, to the merged list, through the existing
`applyNewsCardLimit`. The shared day carried for the snapshot is trimmed to the
same cap.

**Both clients follow in one change.** The web board, the Android screen, the
shared copy source and the generated contracts all move together. The visual
contract is unchanged: the removed banner was outside the `news` origin and
capture, so the at-rest and needs-connection evidence still describes the
screen; `check:visual` is the proof.

## Consequences

- A reader sees every story the site has for the day in one reading order, and a
  reader with no personal digest sees exactly the shared digest they saw before.
- The page can be longer than either digest; the plan's card allowance is what
  bounds it, not the merge.
- The shared-half selection remains a preference over the shared list. The
  personal digest is already generated from that selection, so the merge does
  not widen what the reader hid.
- `?view=public` is no longer a way to see the shared digest without one's own
  stories. That is the removal, not an oversight; the account page is the
  control surface for sources.
- The board carries the shared day twice on a merged answer (once inside the
  merged list, once as `sharedDay`). It is a `no-store` answer measured in
  kilobytes, and the alternative — reconstructing the shared digest on the
  client — would need a second read and could still not restore a deduplicated
  shared copy.
- The assistant's `get_latest_news` tool still reads the shared board narrowed
  by the selection. It never read the personal digest, and this decision does not
  change it.

## What this supersedes

ADR-0079's "shows it by default, with a link to the shared digest" and ADR-0131's
description of the board's two faces. The personal digest itself, the narrowed
candidate list and the nightly write are unchanged.

## Considered options

- **Keep the switch and add a third "all" tab.** Rejected: three tabs for two
  digests is the same problem with another label, and the default would still
  hide the other half.
- **Concatenate without dedupe.** Rejected: a story the reader already read on
  their own list would appear a second time under the shared one.
- **Dedupe by headline.** Rejected: two different articles can share a headline;
  the URL is the article's identity and both digests start from the same list.
- **Show the full shared digest regardless of selection.** Rejected: it silently
  reverses a preference the reader saved, and makes "Global" mean a list the
  account page cannot control.
- **Cache the merged board.** Rejected: personal rows would survive a sign-out
  on a shared device, which is the failure ADR-0079 exists to prevent.
- **Cap each digest before merging.** Rejected: a Free reader would see up to
  ten cards and "5 of N" would stop describing the page.
