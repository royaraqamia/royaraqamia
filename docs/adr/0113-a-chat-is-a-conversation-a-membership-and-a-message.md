# 0113. A chat is a conversation, a membership, and a message — and nothing else

## Status

Accepted (foundation). The surface lands in the pull requests that follow.

## Context

The notifications page has carried a `chats` tab since ADR-0097 with nothing
behind it: `tabOf()` returns `'alerts'` for every row, and the tab renders «لا
توجد محادثات بعد». The product wants three things in it — member-to-member
messages, group conversations, and an assistant — and each of them pulls the
schema in a different direction:

- a DM needs **consent** before a stranger's messages arrive;
- a group needs **membership that can be pending**, the same consent one step
  later;
- the assistant needs a thread that a model writes into, without a second user
  and without the model acquiring ambient authority over the account.

Three schemas for those three things would mean three lists, three thread
components, three realtime subscriptions, and a fourth for the app. The previous
attempts in this codebase to draw one product twice (the bell's dialogue and the
notifications page, ADR-0097) show what that costs.

## Decision

**One membership model, one thread.** `chat_conversations.kind` is `direct`,
`group` or `agent`; every widget reads the same rows.

1. **Consent is a participant status, not a separate request table.**
   `requested` (a DM you have to answer), `invited` (a group you were added to),
   `active`, `declined`, `left`. A direct thread's `status` is derived from those
   rows by a trigger, which is why no client holds an UPDATE grant on the
   conversation: there is no path where a client can open a thread the other
   side has not accepted.

2. **A direct thread is unique by pair.** `direct_key` is the sorted pair of
   member ids, written by the same trigger and backed by a unique index. A
   second attempt to start the same DM fails the insert, and the service answers
   with the thread that already exists rather than creating a parallel one.

3. **Reads are RLS, in both directions.** `private.chat_is_participant` (active
   member of an active thread) guards messages and attachments;
   `private.chat_has_conversation_access` (any status but `left`) guards the
   conversation and its roster, so a pending request is readable by the person
   who has to answer it and by nobody else. The helpers are SECURITY DEFINER
   because a policy that reads `chat_participants` from inside
   `chat_participants` recurses.

4. **Unread is a watermark, not receipts.** `participants.last_read_at` answers
   "is anything newer than mine" for a list and a badge. A row per message per
   member would be the wrong shape for a group of 32 and a write storm on every
   line.

5. **Nothing is hard-deleted.** A message is tombstoned (`deleted_at`), which is
   an UPDATE, so it carries the new row and reaches a Realtime subscriber
   without `replica identity full` (the reasoning in ADR-0060 still holds).

6. **An edit is bounded in time and in column set.** The RLS window is fifteen
   minutes, a trigger refuses a changed `conversation_id`, `sender_id`,
   `sender_kind`, `created_at` or `reply_to_id`, `edited_at` is the server's,
   and a tombstone cannot be undone.

7. **Staff cannot read a live thread.** There is no admin SELECT policy on
   `chat_messages`, and no service-role read path in the surface. The one
   exception is `report_chat_conversation`, which freezes the last fifty
   messages into `chat_reports.snapshot` at the moment of reporting: the
   evidence is built by the database from the real rows, so a caller can neither
   forge a snapshot nor file an empty one, and staff read the frozen copy.

8. **Blocks are enforced where the message is written**, in the insert policy:
   a blocked member's write is refused by the database, not by a UI check.

9. **The assistant is a kind, not an integration.** An `agent` conversation has
   one participant (its owner) and messages with `sender_kind = 'agent'`. The
   model never holds a session: tools it proposes are recorded and applied only
   after the owner confirms, in the pull request that adds them.

10. **Attachments are capped by bytes, not by count.** 25 MB per file, 1 GB per
    member, both enforced in the table and its trigger, because a count cap at
    any size would allow an unbounded total.

## Consequences

- One realtime publication (`chat_conversations`, `chat_participants`,
  `chat_messages`) serves the list, the unread badge and the open thread, and
  the app subscribes to the same three tables.
- A pending DM is visible to both sides: the sender reads «بانتظار الموافقة»,
  the recipient reads the request and can accept or refuse it. Refusing sets the
  conversation `declined`; neither side can then post into it.
- The assistant's write tools are deliberately absent from this schema. They
  arrive as `chat_agent_actions` rows in the pull request that adds them, so a
  tool cannot exist before the confirmation step that applies it.
- The group cap (3 free / 20 Pro) belongs to the groups pull request, where the
  owned-item counter learns the new key.

## Amendment — the group cap is 5 free / 50 Pro

The 3 / 20 step above was picked before the pricing page learned to read the
catalogue. That page prints one "عناصر من كل خدمة" number, and it prints the
smallest non-MCP cap so it can never overstate what the database enforces
(ADR-0093). A single lower row therefore rewrote the headline allowance for
every service: the page said 3 and 20 while habits, notes, links and the rest
were 5 and 50.

`20261113200000_chat_groups_cap_five.sql` moves `plan_limits.chat_groups` onto
the same step as the other owned items. The enforcement layers do not change:
the trigger, `private.owned_item_count` and the Node pre-check read the row.

## Alternatives considered

- **A request table beside conversations.** Two sources of truth for "is this
  open", and a join on every list read. A participant status is the same fact in
  the place the roster already is.
- **Per-message receipts.** Exact for groups, but a write per member per
  message; a watermark answers the only questions the surface asks.
- **A service-role read for the admin view.** Rejected: it is precisely the
  read ADR-0113 promises cannot happen. The snapshot is the compromise, and it
  is bounded by design.
- **Broadcasting message payloads over Realtime.** A hint that a row exists plus
  a pull keeps RLS the single boundary and avoids a payload shape that has to be
  kept in step with the contract.

## Amendment (2026-11-29) — many assistant threads, titled and archived

Decision 9's "an `agent` conversation has one participant" stays. The
one-thread-per-member rule does not: it was a first-release guard (#890), not a
property of the model.

- **The assistant is many threads.** `chat_conversations` gains
  `specialist_key text` (nullable; `null` is the general assistant) and
  `archived_at timestamptz`. `title`, which the table already had, is written by
  the service for agent threads (the catalogue name plus a counter), so the list
  and the thread have one name to draw.
- **The general thread is unique by a partial index, not a trigger.**
  `private.enforce_one_agent_thread` and its trigger are dropped; a partial
  unique index on `(created_by) where kind = 'agent' and specialist_key is null`
  keeps exactly one general thread and still lets the database arbitrate a
  concurrent open with the `23505` the repository already maps. The index
  covers archived rows too: one general thread is for the member's whole life.
  Duplicates left by #890 are therefore reclassified — all but the oldest get a
  synthetic `legacy-general-…` key alongside `archived_at`, which takes them out
  of the index without deleting a row or letting an archived thread free the
  slot. (#2058)
- **Archive is a column, never a delete.** Decision 5's tombstone rule is
  untouched: an archived thread keeps its messages, attachments, actions and
  report evidence, and it can be restored. A live-thread cap (20 Free / 200 Pro,
  the general thread excluded) is enforced by a `before insert` trigger taking
  the same per-member advisory lock, so concurrent creates cannot exceed it.
- **Reads stay RLS.** The archived read is the list's own `security invoker`
  function with a filter; the row's projected name and mark come from the code
  catalogue, not from a second table. Nothing in this amendment widens who may
  read a conversation.

The rest of the record — consent, the pair key, unread as a watermark, the
fifteen-minute edit window, the frozen report snapshot, the byte caps — is
unchanged, because an assistant thread is still a conversation.

## Amendment (2026-11-30) — a longer edit window, enforced in one place

Decision 6's fifteen-minute window was a product choice, not a storage or
security requirement, but the number and its enforcement drifted apart:
`20261115150000_chat_message_client_id.sql` recreated the guard without the age
check while both clients kept hiding the action after fifteen minutes. The
database was accepting edits of any age.

- **The window is twenty-four hours.** `CHAT_EDIT_WINDOW_MS`, the Android
  `EDIT_WINDOW` and `private.guard_chat_message_columns` all carry the same
  value, and `scripts/__tests__/chat-edit-window-migration.test.ts` fails when
  they drift apart.
- **The guard is the only age check.** The RLS UPDATE policy stays identity-only,
  and a tombstone stays final and body-free in the same write. A longer window
  weakens what a read receipt promises: a peer may have marked a line read
  before it changed. It also lets an old edit change the context future
  assistant turns are answered from. A day bounds both costs, neither is undone
  by an edit, and a report still freezes its own snapshot. An indefinite window
  would make those costs permanent, so it is not the choice here.
- **Nothing else changes.** Unread stays a watermark, staff still cannot read a
  live thread, and a tombstone still cannot be undone.

## Amendment (2026-11-30) — a deleted line vanishes from the thread

Decision 5 still holds: a message is tombstoned, never hard-deleted. What changes
is what a tombstone looks like to a reader. The row remains for Realtime, offline
replay, reply ids and the frozen report snapshot, but no client draws a
placeholder for it.

- **The thread read filters tombstones.** `findMessages` asks for
  `deleted_at is null`, and a stale tombstone in the device's local store is
  dropped on the next repaint. The quote of a deleted message is not sent either,
  so a reply keeps its `replyToId` but carries no visible quote.
- **Both clients draw nothing.** The web row and the Android list remove a
  deleted line from what they render; confirmation copy says it will not appear
  in the conversation. The delete-for-me idea stays rejected: a deletion is
  still for both parties, as it was before this amendment.
- **The cost is accepted.** A reader can no longer see that something was
  deleted, so an in-thread trace exists only in the report snapshot. This is a
  presentation decision, not a change to retention or to who may delete.

## Amendment (2026-12-09) — a private thread deletes for both sides

The owner asked for Telegram's private-chat rule: in a direct chat or an
assistant thread, either participant may remove **any** line, and it disappears
for both of them. A group keeps decision 5's sender-only rule.

- **One database gate.** `public.tombstone_chat_message(uuid)` is the only
  writer. It allows an active member of an active thread to remove any message
  when the kind is `direct` or `agent`, and only their own message in a `group`;
  anything else, an unknown id, or an already tombstoned row answers `false`,
  which the service turns into 403. It replaces the repository's
  `sender_id`-filtered UPDATE, so the rule cannot drift between a policy and a
  trigger. A line carrying an open assistant proposal is refused as well: the
  card is a write waiting for an answer, and the surface withholds the control.
- **The attachments go with it.** The function deletes the message's
  `chat_attachments` rows, whoever uploaded them, so a peer's file is not left
  readable behind a hidden line. The bucket's own delete policy stays
  uploader-only; the service removes the objects on the service role only after
  the gate has said yes, and the daily sweep is the backstop for a failed
  removal.
- **The evidence cost is accepted.** A participant can remove a peer's line
  before anyone reports it, exactly as Telegram allows. A report filed first
  keeps its frozen snapshot (decision 7), and nothing is hard-deleted: the row
  remains for Realtime, replay and reply ids, and a tombstone is still final.
- **Both clients mirror it.** Web and Android offer the trash on any settled
  line in a direct or agent thread, and keep it off another member's group
  message. This is not the rejected delete-for-me: the line still vanishes for
  both sides, the difference is who may ask.
