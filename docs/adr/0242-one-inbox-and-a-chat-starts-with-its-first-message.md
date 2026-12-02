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
