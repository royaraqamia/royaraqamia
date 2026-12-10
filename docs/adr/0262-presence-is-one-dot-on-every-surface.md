# 0262. Presence is one dot, on every surface that stands in for a person

## Status

Accepted (2026-12-10). Amends decision 7 and the roster consequence of
[ADR 0212](0212-a-last-seen-is-one-durable-timestamp.md); extends
[ADR 0218](0218-a-list-is-read-when-it-opens-not-on-a-timer.md) to the roster's
presence read; replaces the "no presence dot" note in ADR 0224's orb; uses the
wording pair of [ADR 0249](0249-a-member-chooses-their-presence-wording.md).

## Context

ADR 0212 drew the dot on chat-list rows and the public profile only. It kept it
out of the thread header because the line under the name already carried the
state, and it kept `last_seen_at` out of the anonymous directory projection
because the community hub is one cached document for every visitor.

Two gaps followed. A member could see four answers to one question — the
profile, the chat list, the community roster and the thread header — and the
roster had no answer at all. The assistant and its specialists, which are always
available, carried no status at all, so a persona that answers immediately
looked exactly like an account that has never been seen.

The roster cannot fix this from its document: it is revalidated every five
minutes, so a stamp baked into it is stale for most of its life and, inside the
4-minute window, would light nothing after the cache's first minute. The same
document is also public, and the timestamp deliberately is not.

## Decision

1. **One dot, one predicate.** `PresenceDot` owns the pixels and
   `isOnline`/`ONLINE_WINDOW_MS` owns the rule. `MemberAvatar`,
   `SpecialistMark`, `AssistantMark` and `AssistantOrb` all draw the same dot at
   the bottom corner. Wherever the dot is the only carrier of the state it also
   carries `onlineLabel`, because a colour alone says nothing to a screen reader
   (WCAG 1.4.1).
2. **The thread header carries the dot too.** It sits on the peer's avatar and
   reads the same `lastSeenAt` the header already refreshes every 30 seconds.
   The line under the name stays: both carriers now derive from one stamp, so
   they cannot disagree about the same member. The editable cards put the dot on
   the other bottom corner, because their camera badge owns the usual one.
3. **The roster reads presence through one narrow, session-gated batch.**
   `POST /api/community/presence` takes the visible page's ids (50 at most),
   answers `no-store`, and returns only the members whose stamp is inside the
   shared window, each with the stamp that lit it. A guest gets an empty answer
   and the browser makes no request on their behalf. The endpoint never returns
   an older last-seen, hidden or unconfirmed rows, and the public directory
   projection is unchanged.
4. **The read happens when the list opens, not on a timer.** The roster panel,
   the mobile strip and the search results read on mount, on the new ids of a
   "load more" page, and again when the tab becomes visible. A request already in
   flight for the same id set is shared, so the responsive handover cannot ask
   twice. Stamp in hand, `PresenceAvatar` ages the dot out with the same tick the
   profile uses; nothing polls.
5. **The assistant and specialists are always active.** Their mark carries the
   always-on dot wherever it stands in for a person: roster cards, the hub's
   general and pinned heroes, chat-list rows and group headers, the thread
   header, the floating panel header and the draft header. Its words follow the
   member's assistant voice («متَّصلة الآن» / «متَّصل الآن»); where the header
   already prints that sentence, the dot is decorative and adds no second copy
   for a screen reader. The launcher orb, the large first-screen and empty-thread
   illustrations, and the avatar-dialog preview stay dotless — they are doors
   and pictures, not status rows.
6. **A missing app does not dim the dot.** A specialist whose required app is
   not connected keeps it: the dot says the persona exists and answers, while
   the amber «ربط التطبيق» line says what the member must do next.

## Why not the alternatives

- **A Realtime topic per member.** Refused twice (ADR 0165, ADR 0167): the
  platform authorises a private channel's join against the select policy, so a
  roster-wide presence topic is a leak to anyone who guesses an id, and a channel
  per row is expensive for a passive list.
- **A boolean instead of the stamp.** A boolean cannot fade: the dot would stay
  lit until the next focus, disagreeing with the profile and the chat list, which
  derive from the stamp.
- **Polling the roster every 30 seconds.** ADR 0218 moved lists off wall-clock
  re-reads. Opening and returning to the tab is the honest trigger; departures
  are handled by the tick.
- **Baking the stamp into the cached document.** It is wrong for most of the
  document's life and it publishes member activity to anonymous visitors.
- **A dot on the launcher and the illustrations.** Those are not rows. A status
  there repeats the launcher's job, and the large marks are decorative.

## Consequences

- The four member surfaces agree by construction: one predicate, one window, one
  stamp. They can differ only by freshness, and only in the direction ADR 0212
  already accepted — an arrival appears at the next open or visibility change, a
  departure fades within the window.
- The roster makes one small POST per open (and one per new page), nothing while
  the tab is hidden, and nothing for a guest.
- The chat list, the public profile and the thread header need no new transport;
  the last two already hold the stamp they draw.
- The roster's dots use the neutral wording, because a list of other people is
  not a surface that reports one of them (ADR 0249). The assistant's dot uses
  the voice the member chose.
- `users.last_seen_at` stays out of the anonymous directory projection; presence
  now has a second, narrower door that requires a session.
