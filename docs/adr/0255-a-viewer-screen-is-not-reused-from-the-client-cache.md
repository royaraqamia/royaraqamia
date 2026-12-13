# 0255. A viewer's screen is not reused from the client cache

## Status

Accepted.

## Context

The profile, the two follow lists and the personal feed render the viewer's
standing: the follow control, the two numbers above it, and whether the member
follows the viewer back. ADR-0173 made that answer server truth from the first
byte - no read after paint, no skeleton - and a write's own answer updates the
control beside it.

That promise held on the server and broke in the browser. Next 16 keeps a
dynamic route's render in the **client** route cache for
`staleTimes.dynamic` (120 seconds, `next.config.js`); `force-dynamic` opts out
of the server caches only. The follow write is a route handler
(`POST`/`DELETE /api/users/[username]/follow`), and a route handler invalidates
no client cache. So following a member updated the button in place, but leaving
the profile and returning within the window painted the pre-follow HTML again -
the exact header ADR-0173 says the page must never show. The member could see
it settle on its own two minutes later (the entry's `staleAt`), or immediately
after a cold start, because the client cache is in-memory per document. The
WebView shell made the second case easy to see.

The service worker had already learned this lesson from the other direction:
`isViewerDocument` refuses to write or serve `/u/...` and
`/community/following`, because one visitor's screen must never answer another
(ADR-0071's 2026-11-13 amendment, #1370). The Next client cache is a different
layer with the same rule to keep.

## Decision

**A viewer-scoped page is not kept in the client route cache.** The four pages
that render the follow graph for one viewer - `/u/[username]`, its `/followers`
and `/following` lists, and `/community/following` - export
`unstable_dynamicStaleTime = 0`. Every client navigation asks the server, the
same way it would with Next's own default for a dynamic page. Public pages keep
the global 120-second window, which was a deliberate invocation saving and is
still the right default for a document that is the same for everyone.

**A successful write refreshes the route it changed.** `FollowButton` calls
`router.refresh()` after a follow, an unfollow and an unblock. The client's own
state is correct before the refresh, but the page's cached render is not, and
the refresh both clears the current route's entry and writes the new answer into
the copy Next keeps for back/forward navigation. That copy is restored without
checking its stale time, so a press without the refresh could return as the
pre-write header even with the page's stale time set to zero.

The two halves cover different paths. The page setting covers a write made on
another screen (the roster's follow control, then the profile), and any other
server change this client did not perform; the refresh covers the screen the
member is looking at, and the history entry behind it.

## Consequences

- A navigation to a profile, a follow list or the personal feed is one RSC
  request rather than a cached paint. Those pages are already rendered per
  request on the server; the saving the 120-second window gave them was the one
  thing their content could not safely use. The public hub, post pages and the
  rest of the site keep the window.
- A follow, unfollow or unblock costs one extra RSC request after the press.
  That is the price of correcting the cache rather than waiting for it, and it
  is paid only when the member acts.
- A new page that renders per-viewer, mutation-sensitive state must export
  `unstable_dynamicStaleTime = 0` and row beside `isViewerDocument`. The two
  lists are one policy in two layers: the worker's and the router's.
- `unstable_dynamicStaleTime` is named unstable by Next. It is the only
  per-page lever that can express zero (`cacheLife` enforces a 30-second
  minimum and needs `use cache`), so the next Next upgrade has to check it the
  same way it checks the other experimental config this app relies on.

## Alternatives considered

- **Lower the global `staleTimes.dynamic`.** It fixes every route by making
  every route refetch, which is the invocation cost the setting exists to
  avoid. The problem is four pages, not the site.
- **Wait for the window to expire.** That is the bug: correctness by timer.
- **Keep the page cached and make the follow state a long-lived client store.**
  A cached server render would still seed the store on its next mount, so the
  store needs a timestamp or a write generation to know which copy is newer -
  a second source of truth beside the server for one control.
- **Move the write to a Server Action and call `revalidatePath`.** That does
  clear the client cache, but the write is a route handler shared with the
  native app, and a route handler's `revalidatePath` only marks the server
  cache for the next visit; it does not tell the browser's router that a path
  changed.

## Amendment (2026-12-13, issue #2403): the profile's standing is read, not rendered

The profile is no longer one of the viewer-scoped renders. Its document is the public half - the
member, their published posts, the two public counts, the canonical and the JSON-LD - so
**`/u/[username]` no longer exports `unstable_dynamicStaleTime = 0`**. A revisit inside
`staleTimes.dynamic` paints it from the client route cache; a cold visitor still gets the server
render (ADR-0173's 2026-12-13 amendment holds the reasoning).

What kept the route out of the cache was never the whole page: it was the standing, `followsYou`, the
chat door and the owner's drafts. Those left the render. The control reads
`GET /api/users/[username]/follow` on mount through `useCachedRead` with `revalidateBeforePaint`, so
it **stands pending** until the server answers and never paints a pre-write button; the read is
`focus`-revalidated, which is what keeps another tab's follow from leaving this one stale. Nothing
about the standing is persisted - `sensitive`, `persist: false` - because a control's state has no
use on the device once the screen is gone.

The four pages this decision named are now three. `/u/[username]/followers`,
`/u/[username]/following` and `/community/following` stay on `unstable_dynamicStaleTime = 0`: they
render only the caller's own list or feed, there is no public half to paint first, and a device
cache for them is ADR-0268's decision rather than this one. `isViewerDocument` is unchanged for the
same reason - the two lists still must never answer another visitor - and the profile stays on it
because a cached profile still must not stand in for a runtime shell.

The write still refreshes the route (`FollowButton`'s `router.refresh()`). It no longer repairs a
per-viewer document - there is none - but it still clears this route's cache entry and the
back/forward copy, and the pending read is what makes that refresh honest rather than load-bearing.

A consequence worth naming: a reused document carries the counts as of its render, at most
`staleTimes.dynamic` old. A write's own answer still updates them in place, and the standing read
deliberately does not: a read that started before a write can resolve after it, and correcting the
counts with it would paint the pre-write figure over the write's answer. A guest sees exactly the
staleness a public page already accepts; a member sees their own action reflected immediately.
