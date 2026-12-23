# Chat attachment media belongs to a session, not a row

**Status:** accepted 2026-12-23. Extends [ADR-0139](0139-an-image-is-a-prompt-so-the-page-bounds-it.md)
and [ADR-0247](0247-chat-audio-keeps-playing-in-the-background.md), and builds on the
Local Store's media cache (#1033) and page batch signing (#2302).

## Context

A chat thread paints its cached rows before the Local Store or the network
answers (#495, #1033). Every mounted picture then resolved its own URL: the
component's state started empty, the page batch ran only after a network
refresh, and a snapshot row could mount before the store opened, missing the
device's cached blob and asking the single route instead. While that ran the
bubble drew the download chip — the same shape a file nobody had fetched uses —
then a loading pill, then a faded image. Leaving and re-entering the thread
repeated it, because the signed URLs and blob URLs lived only inside the
mounted row.

A signed URL lives 60 seconds and must not be persisted (ADR-0247); a blob URL
belongs to the document, not the row. Neither is a reason to lose it on every
route change.

## Decision

1. **One attachment media session per identity.** A module-scoped session holds
   signed URLs for the page's remaining minute, blob URLs for bytes already in
   the Local Store, one in-flight promise per attachment (including a pending
   batch), and the synchronous `peekCached` answer a row uses on first paint.
   The session outlives a thread view's mount and is cleared on identity change
   or sign-out; its oldest entry is dropped with its blob URL once the window
   passes 64 attachments.
2. **A row only renders state.** `ChatImage` asks the session for a cached blob
   URL synchronously, subscribes for updates, and falls back to `resolveUrl`
   only when no cached copy exists. While a URL is unresolved it shows the
   reserved box and a neutral placeholder; the download chip is reserved for a
   resolution that actually failed. A device copy paints without the fade and
   loading pill the network path keeps.
3. **The batch starts where the rows come from.** Hydration warms the batch for
   cached rows before painting them, and rows wait on the store-open gate before
   reading the device, so a cold entry does not race the store and mint one
   request per picture.
4. **The session is the single owner of shared blob URLs.** A row's unmount
   cleanup revokes a URL it made itself, never one the session owns; the session
   revokes it when the identity leaves or the memory budget evicts it.
5. **Nothing new is persisted.** Signed URLs stay ephemeral and the Local
   Store's existing media rows remain the only byte cache (ADR-0139, ADR-0247).

## Consequences

- Re-entering a thread paints cached pictures from the session immediately, and
  fresh entries still reserve their box and show a neutral placeholder instead
  of a misleading download affordance.
- The batch for a page is requested from cached rows as early as the store
  read, not only after the network refresh.
- Concurrent mounts of one picture share a request, and a failed cache still
  falls back to the signed URL.
- The in-memory URL map is bounded to 64 attachment entries and disappears with
  the document; the Local Store's 250 MB budget still owns durable bytes.
