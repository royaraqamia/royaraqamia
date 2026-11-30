# 0238. The field keeps its shape and its tools are transient

## Status

Accepted (2026-11-30). Supersedes ADR-0237.

## Context

ADR-0237 docked the six marks in a permanent row under the field on touch. It removed the collision with the browser's selection callout, but it also changed the shape of the composer and the comment row: a field that had been one rounded line now carried a second row everywhere. The owner rejected that trade. A second report on the same screens showed the fixed assistant orb (`assistant-launcher`, `position: fixed` at `--roy-assistant-bottom`) sitting on top of a comment field while it was being typed in — it has no keyboard awareness, and a comment field is not inside a dialog, so `data-keyboard` is not published there.

The emoji tray already has the interaction the field wants: it opens as a panel, leaves on a press outside or Escape, and animates in instead of appearing as a permanent row.

## Decision

1. **The field's geometry is restored.** The docked row and the wrapper it needed are gone; `ChatField` draws the editor and the smiley exactly as it did before ADR-0237.
2. **The marks are a transient overlay.** A selection opens the same six buttons in an absolutely positioned pill below the field, centred on the words, with the emoji tray's fade and slide. Being below the field keeps it out of the native callout's space, so Cut/Copy/Paste/Select All stay browser actions.
3. **The pill closes like the emoji tray.** An outside pointerdown, Escape, or a cancelled selection hides it. The selection it closed on stays dismissed until the member selects again, so the outside press cannot reopen it in the same `selectionchange`.
4. **The assistant orb yields while a field is focused on mobile.** A `body:has(input:focus, textarea:focus, [contenteditable='true']:focus)` rule inside `@media (max-width: 1023px)` fades it out and drops its pointer events; blur brings it back. Nothing moves, so neither the composer nor the page reflows.
5. **All three surfaces share the rule** — the chat composer, the post comment composer and the compact edit box all render `ChatField`.

## Why not the alternatives

- **Lift the orb with the keyboard.** Chrome and the Android WebView shrink the layout viewport, where `--roy-keyboard-cover` is `0`; the attribute is only published while a dialog or a thread holds the watcher. A comment field in the page would still be covered.
- **Reserve a gutter for the orb.** It costs width on every page, and a keyboard-open field still ends underneath the orb's fixed line.
- **Keep the docked row but hide it while idle.** The row is geometry, not chrome: returning it on a long press still moves the composer's neighbours. An absolute pill moves nothing.
- **Suppress the native callout and float over the selection.** Reliable on iOS with `-webkit-touch-callout`, not on Chrome Android; it would take clipboard actions away and needs a device to believe. The pill below the field needs neither.

## Consequences

- ADR-0237 is superseded; ADR-0225's rejection of a permanent tools row stands again.
- No new copy: the pill uses the six labels it already had, so no copy-pair change is owed.
- No Android release note: the change is web-only and no native surface is switched on.
- With the keyboard up on a phone the pill can sit under it; flipping it above the field would need a keyboard watcher mounted by the shared field, which is deliberately not in this change.
- Unit tests pin the pill's dismissal on outside press, Escape and selection collapse; the native callout and the orb's opacity are not observable in jsdom.
