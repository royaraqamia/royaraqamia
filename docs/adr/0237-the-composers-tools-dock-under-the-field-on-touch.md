# 0237. The composer's tools dock under the field on touch

## Status

Superseded by ADR-0238 (2026-11-30). Accepted (2026-11-30). Amends the alternative ADR-0225 rejected and applies ADR-0109's phone rule to the message field.

## Context

`ChatField` is one Tiptap editor on three surfaces: the chat composer, the post comment composer and the compact box a message is edited in. Its six marks float in a selection bubble 46px above the selected words. On a phone or tablet a long press also opens the browser's Cut/Copy/Paste/Select All callout in that same space. The callout is native UI, so it paints over the page regardless of the bubble's `z-50`; a mouse drag opens no callout, which is why the same field looks right on a desktop.

ADR-0225 rejected a permanent tools row above the field: it costs vertical space on the smallest screen for a control used occasionally, and the field already had the selection bubble. ADR-0109 chose the opposite arrangement for note and post dialogs on a phone — tools under the text, directly above the keyboard. The two rules can both hold if the row is docked below the field and only where the callout is in play.

## Decision

1. **A pointer keeps the floating bubble.** Mouse and pen selection is unchanged: drag to select, and the six marks appear over it.
2. **A touch press docks the same six marks in a row under the field.** The bubble is not drawn in touch mode, so nothing of ours sits where the native callout appears. The row keeps the field's selection on a press and applies a mark through the same command as the bubble.
3. **The pointer that pressed last decides.** On a hybrid device a mouse press returns to the bubble and a touch press returns to the docked row; `matchMedia('(pointer: coarse)')` seeds the mode before the first press, so a tablet opens docked.
4. **The native callout is left alone.** Cut/Copy/Paste/Select All stay browser actions. The toolbar keeps its six marks; no clipboard command is reimplemented and no clipboard permission is asked for.
5. **The rule lives in the shared field**, so the chat composer, the comment composer and the edit box get it together.

## Why not the alternatives

- **Suppress the callout.** `-webkit-touch-callout` answers iOS but Chrome Android needs a different trick, the clipboard actions disappear, and Copy/Cut/Paste/Select All would mean ten buttons plus a permission prompt for Paste. It also needs a real device to believe, which this change does not have.
- **Move the bubble below the selection.** Cheaper, but the native menu is not always above the selection on Android, and a field with the keyboard up has little room below the words. That trades one overlap for another.
- **A permanent tools row on every screen.** ADR-0225's rejected alternative. Below the field it is warranted only where a callout competes for the space; on a desktop the bubble already works.

## Consequences

- No new copy: the docked row uses the six labels the bubble already has, so no copy-pair change is owed.
- On touch the marks are visible without a long press; the browser still owns clipboard actions.
- The collision is removed structurally — no CSS suppression, no stacking-context bet against browser chrome.
- No Android release note: the change is web-only and no native surface is switched on.
- Device verification is out of scope. Unit tests pin the pointer switch and the docked row; the native callout itself is not observable in jsdom.
