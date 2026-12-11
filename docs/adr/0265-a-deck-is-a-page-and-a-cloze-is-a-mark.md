# 0265. A deck is a page, its fields are rich, and a cloze is a mark

## Status

Proposed (2026-12-11). Applies [ADR-0149](0149-the-app-roots-wear-the-app-chrome.md)
(chrome is the route's), [ADR-0259](0259-flashcards-are-user-owned-decks-on-fsrs.md)
(the product) and [ADR-0264](0264-an-unsent-draft-is-a-device-record.md) (an
unsent draft is a device record). Extends both.

## Context

The first cut of «بطاقات الاستذكار» kept an open deck and a review in component
state on the tab's address. The deck header drew its own back arrow, which
called `select(null)` and rewrote the query in place; the browser's back press
still left the tab, and the Android shell's walk still left the app. The
composers were plain textareas with a footer of their own, the cloze field told
the writer to type `{{c1::…}}`, and the import button floated above the page
title rather than beside the action that creates a deck. The card, deck and
share dialogues also answered their close request by returning the new value
instead of calling the page's close, so the X, Escape and the hardware back
press did nothing.

## Decision

**A deck and a review are pages, a card's text is Markdown, a cloze is a mark
the writer draws, and every composer is one shell whose draft survives its
close.**

1. **Two routes, one tab.** `/cards` stays the door's tab and the deck list.
   `/cards/[deckId]` and `/cards/[deckId]/review` are pages: `route-kind.ts`
   gives them the secondary chrome, the root layout draws the one shared back
   control, and a reload or a shared link reopens the same screen. The deck is
   read by id from the Local Store; a device that does not hold it lands back on
   the list. Keeping the state in a query on the tab would have needed a
   route-aware exception for its back stack and could never be a page.
2. **The fields are Markdown, edited once and read once.** A card side and a
   deck's description use the same Tiptap editor as a note or a post (lazily
   loaded, so a reader pays nothing), and every reader — the review, the card
   list, the deck page, the shared preview — renders it through one small
   Markdown component. The stored ceilings do not move; the counter counts the
   stored Markdown, the same number the validator sees.
3. **A cloze is a mark, not syntax.** The writer selects words and presses
   «إخفاء» (⌘/Ctrl+Shift+H); the editor paints a chip, the Markdown conversion
   writes `{{cN::…}}`, and reading a stored marker wraps it back into the chip.
   The stored format, the `.apkg` writer, an imported package and the review's
   prompt/answer all stay unchanged. Typing the marker was the only place the
   product asked a writer to learn its storage; the copy no longer does.
4. **One composer shell.** `ComposerSheet` draws the centered title, the fields,
   the status line and one footer whose primary, secondary and cancel actions
   are the same on every width. The close is wired once, so a controlled sheet
   cannot repeat the bug that made three dialogues ignore X, Escape and back.
5. **Closing keeps the draft; discarding is explicit.** The unsent words of the
   note, deck and card composers are device records under the identities the
   store already partitions (ADR-0264), written after the same pause and restored
   on the next open. «إلغاء» closes and keeps; a successful save clears; the one
   way to throw text away is a named «تجاهل المسودّة» with a confirm, in the
   corner menu the note editor already uses for delete.
6. **Import is a creation door.** Importing a package _is_ creating a deck, so
   the deck composer offers «استيراد من Anki» beside its save, and the empty
   state repeats it. The page header carries no creation action of its own.
7. **The list, the screens and the plan move together.** The two new routes are
   surfaces in `perf/surfaces.json`, rows in `docs/mobile/screens.json` and
   `docs/mobile/parity-plan.json`, and `check:screens` regenerates the app's
   route table from the same matrix, so the change lands with its Android note.

## Why not the alternatives

- **Hiding the chrome under the tab.** The address would still be the tab's, the
  back stack would still belong to the door, and a shared link would have no
  screen to open. It is the same amount of UI code with a second rule for the
  shell to learn.
- **A rich field that still asks for a marker.** Two formats on one surface: the
  chip the writer sees and the braces they must type. A mark is one format.
- **Auto-clozing the answer.** The app would have to find the answer's words in
  the prompt, and the answer often repeats a word the writer did not mean to
  hide. The selection is the only reliable signal.
- **Silent discard on close.** It is the opposite of the promise that made the
  draft worth storing, and it is the one case where losing a sentence is
  unrecoverable.
- **Keeping the local list's snapshot for the deck page.** A deck just created
  is in the store before the next snapshot knows it; reading the row by id is
  the authoritative answer.

## Consequences

- A deck is a link. A device that does not hold the deck returns to the list
  instead of showing an empty page; a member's own deck opens from any device
  after the pull.
- Tiptap stays a lazy chunk on the cards surface; the deck page's first paint is
  still the document.
- One small IndexedDB record per half-written note, deck or card, pruned on the
  same thirty-day window as every other composer draft.
- A cloze card is still only reviewable with a marker: the shell refuses a
  «فراغ» card whose front has none, and says so.
- The generated `android/…/shell/Screens.kt` moves with the matrix, so the pull
  request carries an Arabic release note for the app's changelog.
