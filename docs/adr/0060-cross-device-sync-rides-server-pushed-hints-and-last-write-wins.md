# Cross-device sync rides server-pushed hints and last-write-wins

Owned data is single-owner (ADR-0028), so the only cross-device question is _latency_: how soon
device B learns that device A wrote. We answer it with a **hint**, not a payload and not a merge. The
server pushes a signal — Supabase Realtime `postgres_changes` while the app is foregrounded, the FCM
data message of ADR-0059 while it is backgrounded — and on the hint the device **pulls** and
reconciles with last-write-wins on `updated_at` (ADR-0029). The Outbox stays the only writer; a hint
can only cause a pull, so a hint that arrives at the wrong moment costs a wasted request and can never
corrupt state.

## Considered Options

- **A CRDT per record.** Rejected: single-owner, near-single-device data does not justify the storage
  and reasoning cost, and it would be a second merge rule beside the LWW the Outbox already uses.
- **Server-authoritative with version choreography (`etag`/`If-Match`).** Rejected: the device is
  authoritative for its own records, so version negotiation buys conflict handling for a conflict that
  mostly cannot happen.
- **No hints; pull on focus, as today.** Rejected: it is the latency being removed, and it is visible
  whenever two devices are open at once.
- **Realtime carrying the changed rows as the payload.** Rejected: it would make the subscription a
  second writer and skip the idempotent upsert path the contract is built on.

## Consequences

While foregrounded, each account surface holds a live subscription with its own reconnect logic, and
the subscription's payload is ignored beyond "something changed". Owned tables must be in the
`supabase_realtime` publication, which is a migration and a per-environment setting. The pull on a
hint is the same code path as the pull on focus, so there is no second reconciliation to reason about.

## Amendment (2026-12-08, #2262): the hint is coalesced, and the chats surfaces hear only their own threads

The pull was already the only reader, but nothing said how often a hint may cause one. On `/chats`
two surfaces held a table-wide `chat_messages` binding each — the list and the bar's badge — and the
open thread read its header and its whole page again for every insert, so a peer's burst of ten lines
was ten full reads, and a fifty-row page opened fifty presence channels before the member scrolled
(that last one is [ADR-0171](0171-the-topic-belongs-to-the-conversation.md)'s amendment).

The rule is now:

1. **A burst of hints is one read.** The list and the thread read through a trailing 200 ms window
   (`CHAT_REALTIME_DEBOUNCE_MS`), so a run of inserts costs one pull. The one exception is a reader
   pinned to the newest line of a thread: their first hint is read at once, and the rest of that
   burst still folds into the one trailing read.
2. **The list's message binding names the threads it draws.** `subscribeToChatList` takes the
   conversation ids the list holds and sends `conversation_id=in.(...)`, rebuilt only when the set
   changes. A new conversation still arrives through the roster binding (`user_id=eq.<me>`), because
   its first row is the caller's own participant row. Past 100 ids the binding goes table-wide again
   — a filter that long is its own cost, and RLS still bounds what reaches the member. Each
   subscription takes its own channel name: `supabase.channel(name)` answers a live channel of that
   name, so a re-subscribe under one name would stack a second binding instead of replacing the first.
3. **An insert is a delta; only an edit, a tombstone or a receipt is not.** `GET
/api/chats/[id]/messages?after=<created_at>` answers the lines at or after the newest one the
   thread holds (`gte`, so a line written in the same instant is not lost; the client merges by id
   and drops the boundary row it already has). It carries no older-page cursor, and a delta that
   fills a page is answered as the newest page: the client's own page-size check then reads the page
   instead of drawing a gap. A roster hint is the header alone — the receipt is a member's watermark
   moving, never a line.
4. **A screen owns the badge it can already answer.** On `/chats` the list publishes its count of
   conversations with unread and the bar reads it, so the badge opens no second table-wide binding
   and no second aggregate ([ADR-0244](0244-chats-is-a-destination-and-the-bell-is-alerts.md)'s
   amendment). Anywhere else the aggregate is unchanged.

Consequence worth stating plainly: the delta is a read the payload could have carried, and choosing
it keeps ADR-0060's "the subscription is not a writer" intact while removing the page from the live
path. A hint that arrives while a delta is in flight is still just another hint; the debounce is the
only thing that decides how many reads a burst is worth.
