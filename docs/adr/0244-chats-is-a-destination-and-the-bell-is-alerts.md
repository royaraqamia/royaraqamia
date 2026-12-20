# Chats is a destination, and the bell is alerts

The conversation list lived only as a tab inside `/notifications` (ADR-0097), so
reaching a message meant opening the bell and picking a tab from a page whose
name promised alerts. It was the most-used surface behind the least likely door:
members did not find it, and the bell's page read two unrelated things — a
read-and-delete feed and a live conversation list — from one route. Messaging is
now a product, not a corner of notifications.

## Decision

1. **`/chats` is the list, and the bar's second slot opens it.** The Chats
   destination sits beside Home; Home, Chats, Community and Account are the
   four primary slots, in that order, on both clients. A thread stays a
   drill-down: `/chats/[id]` and `/chats/new` drop the bar for the floating back
   control, exactly as `/community/<post>` does.
2. **The bell is the alerts feed alone.** `/notifications` renders one list and
   no tab state; every notification type still lands there. The old addresses
   are temporary redirects in `proxy.ts` (amended 2026-12-20, moved from
   `next.config.js` because Next copies the request query onto a redirect
   destination and `/notifications?tab=alerts` looped on itself):
   `?tab=chats` → `/chats` and `?tab=alerts` → `/notifications`, both without the
   retired query. The destination table in
   `shared/contracts/notifications.ts` now ships the final addresses, so a new
   push payload never names a tab that no longer exists.
3. **The bar badge counts conversations, not messages.**
   `/api/chats/unread-count` reads one aggregate and answers both numbers:
   `count` keeps its message meaning for the rows, `conversations` is the badge
   (ADR-0244's own question: how many chats need me). Each row keeps its own
   per-thread message count, as WhatsApp does. The read stays one round trip, so
   #1803's rule — the badge never opens the list — still holds.
4. **The list owns its guest state.** A signed-out visitor who taps Chats gets
   the sign-in prompt in place, and signing in returns to `/chats`, the same
   pattern the bell already used.
5. **The pair ships together.** The app's bar gains the same slot
   (`ShellTab.Chats`, the shared `chatsLabel`, `MessagesSquare`), and its
   `ShellTab` state list and the chrome contract gain `tab-chats` in the same
   change. The app's chats screen is still the document: `screens.json` keeps
   the port off until `check:visual` passes, and the tab opens the page until
   then, exactly like `/chats/[id]` does today.
6. **The pages are prerendered shells, and the precache slot is still
   `/verify`'s.** _(Amended 2026-12-08.)_ `/chats` and `/chats/new` are
   data-free on the server, so they prerender and the router can prefetch them
   whole; their rows are painted from the identity-scoped Local Store. The
   bar's Chats link asks for the list on pointer or focus rather than in every
   primary screen's viewport, because its client graph is the largest of the
   four slots. They are deliberately **not** in the service worker's precache
   list — that slot belongs to `/verify` — so `sw-routing.js` still stores the
   documents at runtime and the sign-out purge removes them with the rest of the
   member's cache. `/chats/[id]` stays a per-request shell: its address names a
   conversation, and Next cannot prerender an arbitrary dynamic segment without
   enumerating every id; the list's rows prefetch the full route on pointer or
   focus instead.

## Why not the alternatives

- **A fifth tab for alerts.** Four slots is already the width at 393 px; a fifth
  shrinks the measured bar and claims primary frequency for a low-frequency,
  glanceable surface. Alerts stay one tap away on the bell, and grow as a second
  tab inside `/notifications` if they ever need one.
- **A bell sheet instead of a page.** ADR-0097 closed exactly that: unlinkable,
  Back cannot leave it, and a per-row action menu needs a page.
- **Keeping `?tab=chats` as an alias of the list.** Two addresses for one
  destination, and the bar would be lit on a URL that belongs to another
  surface. One redirect is the whole compatibility story.
- **A web-only fourth slot.** The bar is one measured chrome in two clients;
  shipping four slots on the site and three in the app is the drift the parity
  gate exists to stop. The app's own chat list is ported and off, so its slot
  is a label, a glyph and a route — not a second screen.
- **Counting messages on the bar.** A message sum grows with a busy thread and
  reads as work that is not there; the conversation count is the number the
  member acts on, and the row already carries the message count.

## Consequences

- `perf/surfaces.json` gives the `chats` surface `/chats` as well as its thread
  and composer, and `screens.generated.ts` / `Screens.kt` follow.
- `shared/visual/chrome.json` measures a fourth tab, and
  `e2e/__visual__/chrome/at-rest/web.json` and `app.json` are re-recorded with
  it. The notifications capture is re-recorded because its tab row is gone.
- The chats list's copy gains `signInTitle`; the bar's copy gains `chatsLabel`.
  Both are generated into the app's copy objects, and the parity manifest lists
  the new state.
- A database migration adds `chat_unread_totals()`; `chat_unread_count()` stays
  as the single-number contract it already was.
- The app's `NativeSurfaces` no longer special-cases `?tab=chats`, because that
  address is a redirect now, not a route.

## Amendment (2026-12-08, #2262): on `/chats` the list is the badge

Decision 3 kept the badge independent of the list so a member who never opens Chats pays one
aggregate instead of a conversation read (#1803). The cost nobody priced was the screen that draws
both: `/chats` mounted the list and the bar, so one message opened two table-wide `chat_messages`
bindings and two reads — the list page and `chat_unread_totals()`.

The list now publishes its own answer while it is mounted (`publishChatBadge`), and
`useChatUnreadConversations` reads it instead of opening its own channel or reading the aggregate.
The number keeps its meaning — conversations with unread, never a message sum — because the list
counts the rows whose `unreadCount` is above zero. The moment the list unmounts, the bar resumes its
own aggregate and subscriptions.

What follows from that, and is accepted rather than hidden: on `/chats` the badge counts the rows the
list holds. A thread archived with unread, or a page the member has not loaded yet, is still counted
by `chat_unread_totals()` and by the badge on every other screen, so the two numbers can differ by
exactly those cases. On this screen the rows are the answer the member can act on, which is the
property decision 3 was after in the first place.
