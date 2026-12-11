# 0264. An unsent draft is a device record, not a server row

## Status

Proposed (2026-12-11). Applies [ADR-0028](0028-owned-data-is-local-first.md)
(owned data is local-first), [ADR-0029](0029-local-rows-carry-the-id-their-device-minted.md)
and [ADR-0181](0181-the-eyes-are-the-screens-own-state.md) (unsent text is
invisible to the assistant). No issue.

## Context

The chat, comment and assistant composers kept their unsent words in React
state. A refresh, a closed tab, or a phone that killed the app took the sentence
with it — while WhatsApp and Telegram have kept the draft for years. The
surfaces already have an identity-partitioned Local Store, so the missing piece
was not storage; it was deciding that an unsent draft is a record worth keeping.

A draft is also not a write. It has no server row, no Outbox intent, and no plan
slot: nothing outside the device has agreed to receive it, and no other member
may ever see it.

## Decision

**The unsent text is a first-class device record in a `drafts` Local Store, and
it never leaves the device.**

1. **One product store.** `drafts__<identity>` holds one row per composer scope,
   keyed by `chat:<conversationId>`, `comment:<postId>` or
   `assistant:<specialistKey | new>`. The identity partition is the existing one,
   so a shared device and a sign-out isolate drafts exactly as they isolate every
   other owned row.
2. **The hook owns the lifecycle.** `useComposerDraft` returns the field's value
   and writes it after a 400 ms pause, on `pagehide`, on
   `visibilitychange: hidden`, and on unmount. It reads the row back on mount and
   on a scope change. A body with no letters is a delete, not an empty row.
3. **A send clears it; a failure does not.** The hooks clear only after the
   composer reports the send accepted. A refused send keeps the words, which is
   the same rule the message list already follows.
4. **An edit pauses the draft, it does not overwrite it.** The pencil loads a
   settled message into the same field. The unsent sentence is flushed before the
   edit starts, then nothing typed for the edit is stored (ADR-0248).
5. **Retention is the chats' own window.** A draft untouched for thirty days is
   pruned on open; one in use is refreshed by the next keystroke. This is a
   sentence someone abandoned, not a document the product promises forever.
6. **Tabs share the clear, not the keystrokes.** A send in one tab broadcasts the
   scope key over one `BroadcastChannel`; every other tab empties that field.
   Echoing each keystroke would let two tabs fight over one composer.
7. **Not on the server, and not in the Outbox.** Telegram's cross-device draft is
   a different decision about storing unsent text remotely; the WhatsApp promise
   is the one this product makes. The Outbox exists to replay writes the server
   should receive, and a draft is not one.

## Why not the alternatives

- **`localStorage` per composer.** Rejected: it is not partitioned by identity,
  so a shared device needs bespoke clear-on-sign-out code; it has a small quota;
  and it is a second storage contract beside the Local Store the products
  already use.
- **A server draft table.** Rejected for now: it reverses the privacy posture
  (ADR-0181 already keeps unsent text out of the assistant's screen context),
  multiplies writes on every keystroke, and buys only cross-device sync, which is
  Telegram's promise rather than WhatsApp's.
- **`sessionStorage`.** Rejected: it dies with the tab, which is the case the
  member is asking about.
- **A `beforeunload` prompt.** Rejected: it is hostile and unreliable on mobile,
  and it does not restore anything after the refresh it warns about.

## Consequences

- A refresh, a re-open, or a phone process death restores the chat, comment and
  assistant fields as they were left.
- One small IndexedDB database per identity, and one read when a composer
  surface mounts; a guest's draft is written only if they type.
- The chat list does not yet draw WhatsApp's «مسودة» row badge: that string is
  generated copy shared with the native client, so it lands with the native port
  as a pair (ADR-0098).
- The app's own composer storage is not changed here; when its chat surface is
  reached, its draft record follows the same key scheme and is listed as a pair.
