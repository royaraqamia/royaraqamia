# 0270 A destination returns to the spot it was left

Date: 2026-12-12

## Context

#2401 asked to keep the four tab trees — Home, Chats, Community and Account —
mounted once and toggled with `hidden`/`inert`, the way the door keeps its drawn
apps (ADR-0251). The goal is worth having: after a tab round trip the member
lands at the top of a page they had scrolled, and the browser has no reason to
put them back.

The shape does not fit the route model. The four destinations are four
documents (ADR-0146, ADR-0149, ADR-0151): `/community` is a server-rendered,
indexed, ISR hub; `/chats` and `/account` are data-free shells whose client
graphs are deliberately kept off the other primary routes (#2174, #2260); and
`NavHistoryTracker` decides back behaviour from the pathname. One document
holding all four would make the hub a client read, put three destinations'
chunks on every primary route's returning weight — `/` was measured at 224 KB
against a 235 KB ceiling — and leave the history rule keyed to something other
than the address.

What a member actually loses on the round trip is smaller than the data: the
reads are on the device (ADR-0268), the composer's words are too
(`use-composer-draft`, #2418), and what is left is where the page was scrolled.

## Decision

- **The four destinations stay documents; the offset becomes a device record.**
  `frontend/shared/view-return-local.ts` holds one entry per destination under
  `royaraqamia:view-return:v1`: at most eight (the least recently visited is
  dropped), and an entry older than seven days is not restored — a feed has had
  a week of new rows, and the number no longer names a place.
- **It is written while the page is scrolled**, at most once per 250 ms, and on
  `pagehide` and a hidden document. Not at navigation time: by the commit that
  follows, the browser has already put the next page at its top, and the offset
  read there is the new page's zero.
- **It is restored only on a return.** A return is the bar's press on a slot
  (`BottomTabBar` notes it) or a traversal inside the document (`popstate`).
  The second shape is how most tab returns arrive: a press on the slot that
  names the entry behind is turned into `router.back()` before the link's own
  handler runs, so the bar never sees it.
- **A cold load, a reload, a shared link and a push restore nothing.** They are
  arrivals the member did not make from inside the app, and landing them in the
  middle of a page is the surprise this record exists to avoid.
- **The restore re-asserts until the offset is reachable**, on the frame clock,
  for at most 1.2 s, and stops on the member's first gesture. The content that
  makes a deep offset reachable — a list painted from the device cache — arrives
  after the shell, and a short document clamps a scroll to its own height. The
  same late paint is why the browser's own restoration lands near the top on a
  back press; this loop fixes that arrival too.
- **One list of the four destinations.** `TAB_ROUTES` in `route-kind.ts` is read
  by the bar and by the restore, and `Record<TabRoute, …>` fails to compile when
  a slot and the list disagree.
- **No identity partition.** The offset names nothing about the member and is
  the number the page already showed them; one store serves the device, so
  signing out and in again does not throw away "you were here".

## Alternatives rejected

- **Mount the four trees (the issue's shape).** It buys state retention on one
  client, at the cost of a second renderer for the public hub, three
  destinations' weight on every primary route, and a back model that no longer
  reads the address. The native client is where zero-state-loss is a real
  property, and it has it already.
- **Enable Cache Components so Next keeps routes with `<Activity>`.** The
  framework would preserve DOM and state, but it changes the caching model the
  whole site is built on (ADR-0031, the ISR hubs) to hold a scroll offset, and
  it preserves three routes — not the four destinations — before eviction.
- **Restore on every arrival.** A message with a link, a push, a bookmark: each
  would open mid-page. The distinction between "I came back" and "I arrived" is
  the whole feature.
- **Keep the offset in `history.state` only.** It dies with the document, and
  the installed shell closes it; it is also the entry the door's `?tab=` writes
  (ADR-0156), so a tab selection would keep replacing the number.
- **Record on the way out instead of while scrolling.** The effect that sees the
  new pathname runs after the browser has already scrolled the new page to its
  top, and the order of the queued scroll event against that effect is not
  something to build a number on.

## Consequences

- A tab round trip lands where the member was, on the device that left it. A
  second device, a fresh install and a new browser profile start at the top.
- The offset is a place, not an anchor: a list that gained rows since lands
  near the remembered item rather than on it. Small offsets below 24 px are not
  restored — a couple of lines is a flicker, not a place.
- Filters and an open thread are not covered here. A filter that is a mode of
  its page is already in the address (ADR-0147), and the thread a member had
  open is a drill-down document, not state of the list.
- One client component is root chrome beside `NavHistoryTracker`, about 1 KB gzip
  on every route's client graph — priced by the 2026-12-12 CI build and recorded
  in the route ceilings it moved — and no route gained a fetch.
- #2401's memory clause has nothing to be green against: the repository budgets
  transferred bytes and paint, not heap. It is dropped rather than invented.
- The Android client is native and keeps its own screen state; nothing in
  `android/**` changes.
