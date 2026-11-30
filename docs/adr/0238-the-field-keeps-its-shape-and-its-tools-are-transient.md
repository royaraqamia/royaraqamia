# 0238. The field keeps its shape and its tools dock like the emoji tray

## Status

Accepted (2026-11-30). Supersedes ADR-0237.

## Context

ADR-0237 docked the six marks in a permanent row under the field on touch. It removed the collision with the browser's selection callout, but it also changed the shape of the composer and the comment row: a field that had been one rounded line carried a second row everywhere, even when nobody was writing. The owner rejected that trade. A second report on the same screens showed the fixed assistant orb (`assistant-launcher`, `position: fixed` at `--roy-assistant-bottom`) sitting on top of a comment field while it was being typed in — it has no keyboard awareness, and a comment field is not inside a dialog, so `data-keyboard` is not published there.

The emoji tray already has the interaction the field wants. `EmojiTray` renders a full-width panel in the row's flow below `lg` (`mt-2 w-full`, `animate-in fade-in-0 slide-in-from-bottom-2`), floating only above `lg`; it opens on the smiley, and a press outside or Escape closes it. A selection should open the marks the same way, with the same animation and the same dismissal.

## Decision

1. **The field's resting geometry is restored.** Nothing is drawn under it until a selection exists.
2. **A selection docks the six marks in a section under the field.** `ToolsTray` is the emoji tray's twin: the same wrapper classes — in flow, full width, up from the bottom — and a plain bordered section rather than a floating pill. The surface draws it _outside_ the composer row, so the field, the clip, the smiley and the send button move together when the row rises; the field only reports the selection through its handle. Being below the field also keeps the marks clear of the browser's callout above the words.
3. **The section closes like the emoji tray.** An outside pointerdown, Escape, or a cancelled (collapsed) selection hides it. The selection it closed on stays dismissed until the member selects again, so the outside press cannot reopen it in the same `selectionchange`.
4. **The assistant orb yields while a field is focused on mobile.** A `body:has(input:focus, textarea:focus, [contenteditable='true']:focus)` rule inside `@media (max-width: 1023px)` fades it out and drops its pointer events; blur brings it back. Nothing moves, so neither the composer nor the page reflows.
5. **All three surfaces share the rule** — the chat composer, the post comment composer and the compact edit box all render `ChatField`.

## Why not the alternatives

- **Lift the orb with the keyboard.** Chrome and the Android WebView shrink the layout viewport, where `--roy-keyboard-cover` is `0`; the attribute is only published while a dialog or a thread holds the watcher. A comment field in the page would still be covered.
- **Reserve a gutter for the orb.** It costs width on every page, and a keyboard-open field still ends underneath the orb's fixed line.
- **A permanently docked row (ADR-0237).** It solves the callout but changes the composer's shape for a control used only while selecting.
- **A floating pill above the field.** It keeps the resting shape but sits where the native callout is drawn, and a bottom-pinned composer leaves no room below the field for an overlay.
- **Suppress the native callout.** Reliable on iOS with `-webkit-touch-callout`, not on Chrome Android; it would take clipboard actions away and needs a device to believe. Docking below the field needs neither.

## Consequences

- ADR-0237 is superseded; a permanent tools row stays rejected, but a transient docked section on selection is not the same thing.
- No new copy: the section uses the six labels the bubble already had, so no copy-pair change is owed.
- No Android release note: the change is web-only and no native surface is switched on.
- The real app was captured at 393 x 852 in Chromium's touch profile: the section appears under the comment field on selection, the field and the send button rise together, and an outside press removes it. The browser's native callout and the orb's opacity are not observable there.
- Unit tests pin the section's open state and its dismissal on outside press, Escape and selection collapse.
