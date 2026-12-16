# 0268. The device is the first paint for a member's screen

## Status

Accepted.

## Context

Every revisit to a member's screen — the assistant home, the memory page, a
post's comments, the account's usage card — painted the same shape again: the
document arrived, the view mounted, the read started, and a skeleton stood where
the data would be. Leaving and returning did it again. Reopening the app did it
again. On a slow connection, the skeleton was the whole experience.

The mechanism was not a document reload. Tabs navigate with `next/link`, so the
document and the root providers persist. What was lost was the screen's data:
the app is built as cacheable, data-free shells (`ADR-0031`, `ADR-0073`), and
each member screen reads its rows in the browser after mount and keeps them in
component state. Unmounting the route discarded them. Nothing else held a copy.

The caches already in the tree could not fill that gap:

- Next's client router cache holds a _rendered page_ for `staleTimes.dynamic`
  (120 seconds) and `staleTimes.static` (30 minutes), in memory for the life of
  the document. A data-free shell is the same bytes for everyone, so caching it
  does not answer the member's read.
- Every authenticated API answer is `Cache-Control: no-store` at the transport
  seam (`backend/transport/authenticated-handler.ts`), and the service worker
  refuses `no-store`. Neither the browser, the edge, nor the worker may keep a
  member's row. That is the security rule, not an oversight.
- The Local Store and the synchronous snapshot already solved this for the
  products, the chats, the Quran and the public feeds (`ADR-0028`, `ADR-0049`,
  `ADR-0069`, `ADR-0071`, `ADR-0073`). They were applied surface by surface, and
  the member screens that were not on the list kept paying a network round trip
  on every mount.

The per-screen pattern had also begun to diverge: one hook fetched on mount,
another gated on the session, a third wrote its own reducer. The next screen
would have been a fourth copy.

## Decision

**A screen read is cached on the device before it is fetched from the network,
and the network is the refresh that follows.**

One hook, `useCachedRead`, is the only client read a member's surface uses:

- **Three tiers, one answer.** The in-memory tier survives a route change; the
  synchronous snapshot survives a reload; IndexedDB holds the full answer across
  boots. The newer `updatedAt` wins, so a late tier cannot overwrite a fresher
  network answer.
- **A skeleton is only for no copy at all.** A cached copy is painted
  immediately; the read revalidates on mount, and a feed may add focus and
  online. A failed revalidation with a copy on screen keeps the copy and exposes
  the error; it never blanks the page.
- **Identity is the partition.** The key never carries a member id, and the
  IndexedDB database carries `readcache__<identity>` so the Local Store
  registry closes it when the signed-in account changes.
- **Bounds are part of the contract.** 200 entries and 50 MB per identity,
  evicted least-recently-accessed first down to 90%; one entry over 256 KB is
  not persisted; a list's copy expires after 30 days, while an identity fact
  (the assistant's name and face) does not.
- **The synchronous tier is not for every read.** `sensitive: true` keeps a
  read out of `localStorage` and persists it only in the IndexedDB partition.
  The memory page (health, legal and financial facts) uses it first. A
  same-origin encryption key would not defend against the threat that matters
  here — script running on this origin can read the key and the data — so this
  change does not add cryptography theatre. If at-rest protection against a
  device is required, the Android shell's Keystore is the correct holder and the
  web cache stays out of that threat model.
- **Authorization truth is never painted stale.** `revalidateBeforePaint` is the
  one opt-out, reserved for reads that authorize a spend or a destructive
  action. Everything else paints the last answer and revalidates; a control that
  acts on cached data waits for a fresh answer (`isFresh`), and the server
  remains the only authority for every write. The per-read entitlement and
  security table is [Member read policy (device cache)](../security.md#member-read-policy-device-cache).
- **A write's answer is the new copy.** `setData` updates all three tiers
  without a round trip, so a comment, a forget or a settings switch does not
  flash back to the pre-write list.

The first migrations in this decision are the assistant home, the memory page,
a post's comments, and the account's usage and plan cards. The Local Store
surfaces (the products, the chats, the Quran) keep their own stores and their
own first-frame snapshots; moving them onto this hook is uniformity work, not a
correctness fix, and it follows separately. Notifications, the homepage's app
order, the session profile, intent prefetch and keep-alive tabs are the next
phase.

## Consequences

- A revisit to a migrated screen paints its rows before any network answer. On
  a slow connection the difference is the whole wait; on a fast one it is the
  difference between a skeleton and content.
- A genuine first visit with no device copy still reads the network and still
  draws a skeleton. That floor is honest: there is nothing to paint yet. Intent
  prefetch and server rendering of member data are the only things that move it,
  and both are later decisions.
- The route's UI state still resets on navigation (a filter, an open editor,
  scroll position). This decision is about data, not a kept-alive view; the
  primary tabs get the keep-alive treatment in a later phase.
- The durable tier follows the Local Store's sign-out policy: the pointer to the
  partition and the synchronous snapshots go, Cache Storage is purged, and the
  old account's IndexedDB rows stay under a namespace the cleared pointer can no
  longer open (`ADR-0084`). A hard reload also clears the in-memory tier.
- Storage is bounded per identity, not per origin: two accounts on one device
  each get their own 50 MB ceiling, and the service worker's own cache budget is
  untouched.
- A surface that renders a mutating control must update the cache with the
  server's answer (`setData`) rather than its own guess. A cached list is the
  last answer, not an optimistic wish.

## Alternatives considered

- **Raise `staleTimes`.** It caches a data-free shell a little longer. It cannot
  cache a member's row, and `no-store` would still refuse its data read.
- **Cache member data in the service worker.** `no-store` is the rule that keeps
  one account's screen from answering the next on a shared device
  (`ADR-0175`). Widening it would trade a skeleton for a leak.
- **Adopt TanStack Query or SWR.** Both are good tools, and a greenfield client
  would reach for one with a persister. This client already has a Local Store,
  a synchronous snapshot, a sync engine and an Outbox; a second cache would make
  two sources of truth and break the offline path. The existing layer is
  generalised instead.
- **Server-render the member's data into the document.** It makes the first
  byte carry the rows, but the document becomes per-viewer, must be `no-store`
  and loses the cacheable shell and the offline path the last three ADRs built.
- **Keep the route mounted instead of caching.** Keep-alive fixes UI state, not
  a cold start or a reopen; without the data cache the first paint after a boot
  still waits. It is the second half of the native feel, not a replacement.

## Amendment (2026-12-12): the homepage strip paints from the device

The homepage's app strip is not one screen's read: `HomeServicesProvider` is
mounted by the root layout, so every route carries it. Routing that one list
through `useCachedRead` would put the hook and the synchronous snapshot into the
shell's initial JavaScript for every route, and `/community` has about one
kilobyte of headroom under its weight ceiling. The generic layer is the right
shape for a screen; it is the wrong shape for chrome.

The strip is one small ordered list per account, so it gets a dedicated
`localStorage` entry keyed by the account id. `useSyncExternalStore` reads it
through the server snapshot first and re-reads it before paint, the same
hydration order the snapshot tier uses; a write is recorded only after the
server accepted it, and a failed read keeps the cached list instead of replacing
it with the guest's. The guest's own list is unchanged. No IndexedDB tier is
needed: the list is kilobytes and a lost copy costs one network read.

The same budget rule defers the notification feed. Its provider is also root
chrome, and the feed is large; caching it belongs on the notifications page
itself (with the root provider narrowed to the unread count), not in a hook the
shell pays for on every route.

## Amendment (2026-12-12): the notification feed is the page's

The earlier amendment deferred the feed because `NotificationProvider` is root
chrome. It is now split at that boundary:

- **The shell owns the number and the channel.** `NotificationProvider` reads
  `/api/notifications/unread-count` and keeps one Realtime subscription. It fans changes out through `subscribeToEvents`; it no longer
  holds rows, the feed reducer or the three mutation handlers.
- **The page owns the rows.** `/notifications` reads the feed through
  `useCachedRead`, sensitive and identity-partitioned, so its first screen can
  paint from IndexedDB. The optimistic mark-read, mark-all and delete handlers
  live there and correct the shell's number through `setUnreadCount`; the
  Realtime event schedules a count refresh in the shell, so a local optimistic
  number is settled by the server rather than adjusted twice.
- **One channel for the badge, one for the open feed.** The page opens
  `notifications_feed` only while it draws the rows; the shell's channel stays
  for the count everywhere else. Two subscriptions exist only on the page,
  never on every route.

This is the shape the budget rule asked for: the hook and the snapshot stay off
every route, and the route that draws the feed pays for its own cache.

## Amendment (2026-12-12): the session profile paints from the device

`SessionProvider` resolves `getSession()` and then `/api/me` on every boot, and
`AccountView` drew its skeleton until both answered — on a revisit, for a
profile the device had painted minutes earlier. The provider is the shell, so
the generic read cache is again the wrong shape: its hook and snapshot would
ride every route for one small object.

- **A dedicated entry, one per account.** `frontend/shared/session-profile-local.ts`
  keeps the three strings the card draws — name, avatar URL, bio — in
  `localStorage` under the account id, read through `useSyncExternalStore`. The
  synchronous read means the first client frame of a reopen already carries the
  card; the value is derived during render rather than seeded through an effect,
  because an effect paints one empty frame first — the flash the change removes.
  The email, handle, gender wording and calendar stay in the session state and
  reconcile a moment later; storing them bought no first paint and cost the
  shell's weight budget.
- **Authorization truth is never painted.** `isAdmin` is not stored: the server
  is the only source for the allowlist.
- **Reconcile, do not replace blind.** `/api/me` still runs on resolve and
  writes its answer over the entry. A failed read keeps the device copy instead
  of blanking the card, and a late answer for an account the session has already
  left is ignored rather than rewriting the entry.
- **The pointer and the entry leave together.** Both sign-out paths and the
  expiry branch remove the entry beside `clearPersistedIdentity()`; an expired
  or signed-out session cannot paint a profile the device no longer names.
  Without a live session the card paints read-only — a paint is not a
  credential, and every write still needs the cookie (ADR-0031).
- **The pages ask "resolving" before "guest".** `/account` and `/notifications`
  consult `useSession().isLoading` before the `!user` branch, so a signed-in
  reopen is never told it is signed out while the check runs (#2139). The
  account's usage card was already cached by `useMyUsage`; it was only hidden by
  the page-level skeleton, so the skeleton is now reserved for a device with no
  copy at all.

## Amendment (2026-12-12): the read is warmed by the same gesture as the route

The intent prefetch (#2174) fills the router cache with a destination's
data-free shell; the member's rows still started after mount, so a tab tap was
two sequential round trips. The "intent prefetch" this decision named as the
next phase now has its second half:

- **`prefetchRead` fills the same tiers the hook reads** — memory, the
  synchronous snapshot (through the surface's own `snapshotTrim` and `sensitive`
  rule) and IndexedDB when the surface persists — from the pointer, focus or
  press gesture that already prefetches the route. No mounted hook, no render.
- **One request per read.** A module-level registry keyed by
  `(identity, key, version)` shares the in-flight promise between a warm and the
  mount that follows it, and a warm leaves a hand-off stamp the first mount
  consumes: the prefetched answer is the copy painted, not a second fetch. The
  stamp expires, so a gesture that never became a tap costs one bounded read and
  the mount that follows much later revalidates as before.
- **The read accepts an optional `AbortSignal`.** An abandoned gesture aborts
  the request and writes nothing; a read that resolves after the abort is
  dropped rather than painted over a fresher copy.
- **Chrome pays nothing until the gesture.** The warm modules are dynamic
  imports inside the handler. The bar is root chrome, so a destination's read
  module must not join every primary route's first JavaScript — the same budget
  rule that kept the hook out of the notification and session providers above.
- **The first surfaces are the account tab's usage read and a post card's
  comments page.** `/chats` is still the Local Store hook: it is ported to
  `useCachedRead` first and warmed after, so one cache remains the source. The
  Community hub, the following feed and a profile are server-rendered, so their
  data is the route fetch itself, not a warmable read. Idle-warming the other
  primary tabs is deliberately not part of this phase: a read nobody gestured
  for is bytes the member did not ask for, and it needs a measured idle budget
  rather than a viewport pass (ADR-0251).

## Amendment (2026-12-13): the shell badges and the guest strip paint from the device

The chrome around the account strip still started from zero on a reopen: the
guest's strip waited for the session check before the door would draw it, and
the Chats and notification badges drew nothing until their counts answered
(#2404).

- **The guest strip is a store, not an effect.** `HomeServicesProvider` keeps
  the account's entry as above and now reads the guest's list through the same
  `useSyncExternalStore` shape, with an empty server snapshot and the device's
  answer on the hydration frame. A member whose identity pointer is missing is
  indistinguishable from a guest until the check answers, so a device that
  really used the door as a guest paints its strip and the existing session
  swap replaces it; the guest entry is cleared after a sign-in merge, so the
  flash needs both a lost pointer and a stale guest list.
- **One entry, two integers, for both badges.** `frontend/shared/badge-counts-local.ts`
  keeps the last Chats and notification counts under the account id, read
  synchronously. Both providers are root chrome, so the entry is the whole
  cost: no hook, no snapshot, no IndexedDB tier. The number is derived during
  render from the persisted identity, so it paints while the session check is
  still running, and every real answer settles it — `/api/me`'s chat count, the
  mounted list's own number, the badge's aggregate read, focus and Realtime.
  An optimistic mark-read is not written: only a count the server confirmed
  becomes the next boot's copy.
- **The entry leaves with the profile.** Both sign-out paths and the expiry
  branch remove it beside the cached profile, so a shared device shows a guest
  no account's numbers.
- **The budget rule is unchanged.** The module rides every route, so it is
  priced by the runtime weight gate like the strip: a ceiling moves only from a
  CI build-artifact measurement, never from an origin snapshot.

## Amendment (2026-12-13): the remaining member reads are on the list, and the list is checked

Phase one migrated the assistant, the memory page, a post's comments and the
account's usage/plan cards; the notifications split moved the feed. The surfaces
that were not on that list still started from a skeleton on every mount, and the
policy table in `perf/surfaces.json` still said `needs-connection` for reads that
had already moved (#2402).

- **The last `useGatedRead` is gone, and so is the hook.** `/account/blocked` was
  its only consumer; the blocked list is now a `useCachedRead` entry, sensitive
  because the rows name people a member chose to block, so only the identity's
  IndexedDB partition keeps it. Its unblock writes the server's answer into the
  copy. With no caller left the hook and its reducer were deleted rather than
  kept as a second, uncached way to read a member's rows.
- **Coding moved whole.** The task list, the connected workspaces and the repo
  picker, and the task detail are `useCachedRead` entries. The detail's five
  second poll is now the refresh behind the paint instead of the first paint. The
  list keeps `staleAfterMs` so a quick return does not shrink the pages the
  member loaded.
- **The apps surface moved.** `/mcp/apps` and `/mcp/apps/[id]` had a session-only
  `Map` (`apps-cache.ts`) that survived closing the sheet and nothing else. The
  connections list, the catalogue's default page, the inbound clients and one
  connection's tools are `useCachedRead` entries now, sensitive and
  identity-partitioned; that module is deleted. A search term is the member's
  own and is still not kept, but the empty box is the page the device paints.
- **The roster's follow states moved.** The hub's per-viewer half was a mount
  read in `app/community`; it is an entry keyed by the visible roster, memory and
  snapshot only (every permutation of ids would be its own IndexedDB row). The
  personal feed stays server-rendered for the reason its row already records.
- **Chosen, not migrated, and named as such.** The chats thread/list, the account
  submissions lists, LinkSnap and the products already paint from the Local
  Store's own snapshots; ADR-0268 calls moving them onto the hook uniformity
  work, not a correctness fix. Their rows now say `device` with the store module
  that proves it. Reads that must stay live are `live` with the reason, or — when
  they sit inside a device-painted screen — a `liveReads` entry beside it: an
  edit form loading the record it is about to overwrite, a search box, the
  companion's grants, a cohort list that may have closed, a thread partner's
  identity the channel invalidates.
- **The table is the policy, and `check:read-policy` is what keeps it true.**
  Every surface carries `readPolicy`: `device` (with `cache` — `snapshot`,
  `indexeddb` or `local-store` — and the modules that reach for the copy),
  `live` (with the reason it must not paint stale) or `none`. The check fails
  when a claim is not backed by code, when a `useCachedRead` call site is not
  named by a device row, when a `liveReads` entry no longer reads on mount, and
  when a route paints a mount read through its own modules or the views it
  imports without a policy. The scan follows the route page into
  `@/frontend/ui/**` to a bounded depth; a read two helpers deep is still
  review's job, which is why the modules are named rather than inferred. It runs
  beside `check:surfaces` on every pull request. The entitlement and security
  classification is [Member read policy (device
  cache)](../security.md#member-read-policy-device-cache) (#2409).

## Amendment (2026-12-15): the read cache is invalidated across tabs

The three tiers were per-document except for the synchronous `localStorage`
snapshot, so a sensitive read kept in IndexedDB let a second tab paint its old
memory copy until the next mount, and a sign-out in one tab left another
painting the account (#2405).

- **One small channel.** `frontend/state/cached-read/channel.ts` owns the
  `royaraqamia:read-cache` `BroadcastChannel` protocol and opens a channel only
  while a tab has a subscriber. Messages never carry rows: an invalidation names
  `{ identity, key, updatedAt }`, and a reader re-reads the durable tier only
  when that stamp is newer than its own copy before updating memory and, when
  not sensitive, the snapshot. A purge message clears the identity's memory and
  snapshots; an account strip message refreshes the root provider's order.
- **Every tier write announces itself** after the durable write lands (`setData`,
  a successful network or prefetched read, and `invalidate`'s forget), so a
  sibling tab updates without a navigation. In-flight reads started before a
  purge are dropped by a purge epoch rather than painting the account back.
- **Sign-out and the account strip share the channel.** Both sign-out paths and
  the session-expiry branch announce the purge after clearing the identity
  pointer; the receiving tab clears its persisted pointer and drops the strip
  instead of waiting for a remount. The channel module is the only read-cache
  module the shell carries; the cache modules stay out of the first JS and load
  on demand only when a purge arrives.

## Amendment (2026-12-16): the cached revisit is measured and guarded

The rule "a skeleton is only for no copy at all" now has a browser gate (#2406).
`e2e/cached-revisit.spec.ts` visits the four primary tabs and the migrated
member surfaces, leaves each in the same document, switches the connection to
Slow 3G and taps back. It records tap → cached content and watches every frame
for the surface's loading skeleton; `perf/cached-read-budget.json` sets the p95
budget (100 ms design target on a warm device, 250 ms CI ceiling) and
`scripts/cached-read-budget.ts` holds the decisions. The guest rows use no
account, and the signed-in rows use the existing test-account fixture. The gate
runs in the existing `E2E: Offline` job and adds no runtime JavaScript to any
route: it measures the DOM the cached read already paints. Cache hit/miss and
the painted copy's age stay on the `/api/app-perf` launch beacon and the shell's
diagnostics screen, so the device's telemetry and the web's budget share one
vocabulary without a second instrument.

## Amendment (2026-12-16): the at-rest classification is its own decision

The note that a same-origin key would be cryptography theatre answered the web's
threat model, not every stored class or the Android shell. [ADR-0285](0285-the-key-holder-for-at-rest-protection-is-the-shells-keystore.md)
now carries the classification: never persisted, persisted plaintext per
identity, and persisted with device-held protection. The web stays exactly as
decided here — sensitive reads remain plaintext in `readcache__<identity>`
IndexedDB and never in the synchronous snapshot, with no encryption key. In the
bundled shell (`https://localhost`, ADR-0281) the sensitive class moves to a
Keystore-backed native cache under the existing `rr-session-refresh` holder
shared with the auth seam; [#2584](https://github.com/royaraqamia/royaraqamia/issues/2584)
is the work order. Non-sensitive reads and the Local Store products keep the
path described above.
