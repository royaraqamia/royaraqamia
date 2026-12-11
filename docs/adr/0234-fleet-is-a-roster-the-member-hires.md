## Amendment (2026-12-11) — the roster is a door of the Chats list

Decision 1 moves the fleet, not the furniture: `/assistant` is still the general
assistant's home and still answers `?specialist=<key>` with that specialist's
settings hero, which is the door a chat header opens. What leaves it is the
roster and its search. Every conversation starts from the Chats list, so the
fleet is hired from there: a floating action opens `/chats/start`, «محادثة جديدة»,
and that page draws the two things a conversation can start with, under two tabs.

- **«الأشخاص»** filters the visible directory the page is prerendered with. It is
  the window `/community` already publishes, read through the same cached loader,
  so the picker adds no endpoint and no directory read. The list is alphabetical
  and drops the member's own row; the roster is one page, so a word it cannot
  answer is asked of the authenticated member search
  (`GET /api/chats/members?q=`) — the picker spends a request only on a miss,
  and that search cannot see a member the directory hides.
- **«الوكلاء»** reads the catalogue when its tab is first opened, because that
  half is per-member app state and a member who writes to a person should not pay
  for forty specialist cards. Its row is the compact card without the edit
  controls: the pen and the face stay in the chat header's settings screen, so a
  picker never reads as a settings page.
- **The tab is a view, not a route** (ADR-0147): `?tab=team` names the second one,
  `replaceSearch` writes it without a navigation, and Back still leaves for
  `/chats`. The page itself stays prerendered — reading the tab with
  `useSearchParams` would have pushed the roster out of the document.
- **The picker is its own route.** `/chats/new` remains the request screen every
  profile's «راسلني» prefetches, and the draft that writes nothing until the first
  message. Putting the roster in that document would charge every profile visit
  for a list it never draws (#2279).

Decision 4 is unchanged: the Chats tab still leads with the threads, and #1860's
"the member search moved to the profile" still holds for the tab itself. The FAB
is a door beside the list, not a search field above it.

This is a document surface: the app opens the page, so no Kotlin twin is added and
`docs/mobile/parity-plan.json`'s `assistant` row drops the roster from its reason.
