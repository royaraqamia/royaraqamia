# One inbox, and a chat starts with its first message

The assistant hub listed the member's agent threads, and the notifications
page's Chats tab listed the same rows again. Repeated «محادثة جديدة» taps wrote
a conversation row before any message, so both lists filled with numbered
copies of the same specialist whose preview read «لا رسائل بعد». The general
assistant was a single row by a partial unique index, even though the member
could reasonably want several separate conversations with it.

## Decision

1. **The Chats tab is the one inbox.** `/assistant` is a roster: it hires a
   specialist and opens a draft. It draws no conversation list and no archive.
2. **A chat starts on its first message.** The draft POST creates the
   conversation after every refusal (allowance, queue, cap) has been checked,
   in the same request as the question and its turn. Both list RPCs and the
   archive read refuse rows with no visible message; pending direct requests
   stay because they are state, not empty chats.
3. **The general assistant has many chats.** The partial unique index is gone;
   `createAssistantThread` always creates a row, including for a null key, and
   the Chats tab groups threads by catalogue key with the general assistant
   pinned first. The scheduled task runner keeps `startAssistantThread`'s
   idempotent single general thread.
4. **Existing empty rows are deleted, not archived.** Only rows with no
   message, no agent action, no turn, no render and no memory are removed.
   Archiving an invisible row would keep a row nobody can reach and count it
   toward the cap.
5. **Editing is split.** The hub card's pen opens name / voice / tone / note;
   its face opens an avatar dialog drawn from the same component as the
   account's face. No chat header carries an edit button.
6. **New chat is a plus at the inline-end of the assistant header**, in both
   the full thread and the floating panel. It opens a draft; the current chat
   is untouched and stays in its group. The cap is handled by the Chats tab's
   existing archive action, never by silently archiving a chat the member did
   not ask to put away.
7. **The first message is text only.** There is no conversation to upload into
   until it is sent, so the draft composer refuses attachments and says so;
   the thread's composer takes over with the member's real quota immediately
   after the first message.

## Why not the alternatives

- **Hide empty rows in the client only** leaves them in the cap and in any
  other reader, so two surfaces can still disagree.
- **Archive empty rows** satisfies ADR-0113's letter but not the member's
  request: they remain reachable, and they still consume a slot.
- **Keep the general assistant unique** makes its chat list a second copy of
  the same thread, which is the confusion this change removes.
- **Auto-archive the current chat on New chat** destroys the discoverability
  the member asked for: a fresh chat must not put the old one away.

## Consequences

- `chat_conversations.kind = 'agent'` no longer means one row per member for a
  null `specialist_key`; the task runner's idempotent door is explicit.
- The cap now counts general chats with messages, and excludes empty rows.
- Android keeps its own delayed plan; the web-only change does not touch
  `shared/copy` or the parity manifest.

## Amendment (2026-12-08) — the first message may carry files

Decision 7 made the draft text-only because the write order left nowhere to put
a file, not because a member should not open with a picture or a recording.

- **The draft has the thread's composer.** The first message may carry an image,
  a document or a voice note, and the field is the same one the accepted thread
  draws (#1859's panel already worked this way).
- **The order is mint, upload, start.** The storage policy reads the
  conversation id from the object's first folder, so the client mints the thread
  first, uploads the staged files to it, then starts the first turn with their
  metadata. Nothing is written while the member is composing; closing an
  untouched draft still writes no row.
- **An abandoned send may leave an empty row.** A send that mints the thread and
  is then refused leaves a conversation with no message. Both list reads and the
  cap already ignore such rows (decisions 2 and 4), so it is unreachable and
  costs nothing; the attachment sweep owns any object the failed send uploaded,
  and a daily thread sweep applies decision 4's predicate to the rows created
  after that migration, so the invisible set does not accumulate.
- **General and specialist share the door.** A specialist draft starts a new
  thread under its key; the general draft asks
  `POST /api/chats/assistant/new` for a new one, because the panel's
  `POST /api/chats/assistant` is the idempotent single-thread door.
- **One door.** The one-request `POST /api/chats/assistant/draft` is removed
  once the split flow is live: mint, upload and start is the only way to begin
  an assistant chat, so there is no second creation path to keep in step.

## Amendment (2026-12-11) — the first turn reads the thread it is about to write into

The mint-first order above gave the thread an upload path but left the turn
start reading it through `get_chat_thread`, the surface's projection, which
presents only a chat with a visible message. A first send therefore answered
`404 المحادثة غير موجودة`: the conversation existed, the files were uploaded,
and the write that would have given it its first line was refused before it
could.

- **The turn start asks its own question.** `ChatService.getThreadForTurn`
  reads the conversation and the caller's active roster row, so the write that
  creates the first message can see the thread it was started on. Archived
  threads and non-members are still refused, and the surface's read is
  unchanged.
- **The list rule stands.** A conversation is still not a chat until its first
  message lands: both list RPCs, the archive read and the cap keep refusing an
  empty row, and the daily sweep keeps removing one an abandoned send leaves.
- **The empty row is now only the leftover.** A send that mints and then fails
  after the start (a network drop, a stopped tab) still leaves a row, as the
  earlier amendment says; a send that reaches the start writes its message.
