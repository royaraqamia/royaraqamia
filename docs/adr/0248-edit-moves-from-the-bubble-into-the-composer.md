# The pencil loads the composer, not a second field in the bubble

Editing a chat message or a post comment used to open a second input in the row
that was being changed: a `compact` `ChatField` with its own Save/Cancel inside
the bubble (`chat-message-list.tsx`), or a second `PostCommentField` inside the
`<li>` (`post-comments.tsx`). Android drew the same two fields. Each surface
therefore held two drafts, two action rows and two copies of the same formatting
tools, while the composer underneath sat idle. ADR-0238 counted the compact box
as one of the three `ChatField` surfaces; after this change there are two.

## Decision

1. **One field per surface.** The pencil on a settled message or comment sets
   edit state in the owning surface, puts that body into the existing bottom
   composer and focuses it. The bubble/row drops its editor and keeps only the
   pencil and the `edited` mark. The composer's Save replaces Send, a Cancel
   button sits beside it, and the paperclip, microphone, staged-file previews and
   the assistant's stop slot are hidden while editing.
2. **Edit is an explicit variant, not a boolean.** `ChatComposer` and
   `PostCommentField` take a discriminated `mode` (`compose` or `edit` carrying
   `onSave`, `onCancel`, `saving` and the two labels). Every compose-mode path
   stays as it was; only the edit branch changes the end slot.
3. **The unsent draft is stashed, staged files are not touched.** The surface
   keeps the draft that was in the field in a ref before loading a body. Cancel
   restores it verbatim; a successful save drops it; a refused save keeps the
   editor open with the new text so nothing is lost. Files already staged for a
   new message stay in the composer's state and are simply hidden during the
   edit, so they come back afterwards.
4. **The write rules stay where they are.** Chat keeps its 24-hour window and
   `عُدّلت` stamp (`canEditChatMessage` and the server gate); comments keep their
   per-member write budget and `عُدّل` stamp. The same `PATCH` endpoints and the
   same optimistic row updates are used — only the field that calls them moved.
   The six marks, the selection tools and the emoji tray follow the field, so an
   edit is still made in the marks the text was written in (ADR-0193, ADR-0238).
5. **The two clients move together.** On the site the chat thread and the
   floating assistant panel each own the edit state and pass `mode` to their
   `ChatComposer`; the post page passes it to the docked `PostCommentField`. In
   the app `ChatThread.kt`, `AssistantSheet.kt` and `PostCommentsSection.kt` do
   the same with their own footers — only the attachment control is shared
   natively. The row's pencil calls `onEditStart` instead of saving in place.
   `docs/mobile/parity.json` already pairs these files, so no row changes; no
   surface switch changes either (chats stays off, community-post stays on).
6. **Copy comes from the same source on both sides.** Chat reuses `save` and
   `cancel` from `chat-thread.json`; the assistant gains those two keys in
   `assistant-panel.json`; comments gain `commentSave` beside the existing
   `commentCancel` because `commentSubmit` means «نشر». Each key is rendered by
   the web reference and the paired Kotlin file, so `check:copy` and
   `check:parity` still hold.

## Why not the alternatives

- **Keep the edit bubble.** It is the current state: two drafts, two toolbars
  and a cramped row that fights the native callout on touch.
- **A modal editor.** Right for a whole post body (`post-composer-dialog.tsx`),
  too heavy for one line of a message or comment, and a third field to keep in
  step with the composer.
- **A mobile-only modal.** It would split the two clients and fail the parity
  gate for a change that is the same gesture everywhere.

## Consequences

- `ChatField`'s `compact` variant is gone: no caller needs a one-row field any
  more, and the emoji switch is decided only by whether the surface supplies
  one.
- The e2e specs now edit through the composer; the unit tests assert that a
  refused save stays in edit mode and that Cancel restores the prior draft.
- The Android change ships with an Arabic release note in the same pull request.
- No API, migration or database change: the edit window, stamps and write
  budgets are unchanged, only the surface that calls them.
