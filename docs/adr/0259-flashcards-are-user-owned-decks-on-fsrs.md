# 0259. Flashcards are user-owned decks scheduled by FSRS

## Status

Accepted (2026-12-09). Applies [ADR-0075](0075-plans-meter-credits-and-cap-ownership.md)
(a cap is a standing owned item), [ADR-0093](0093-plans-count-items-and-actions.md)
(the database is the source of truth for a cap) and
[ADR-0117](0117-the-document-is-the-app-until-a-port-is-the-same-screen.md)
(the document is the app until a port is the same screen). The work order is
[docs/specs/flashcards.md](../specs/flashcards.md).

## Context

The owner wants the AnkiDroid idea — spaced repetition over a member's own
deck — as a product in the family, themed like the rest. The idea, the
scheduling model and the file format are free to reimplement; Anki's code, its
assets and the Anki/AnkiDroid names are not, and none of them is used here.

The first scoping pass proposed monthly authoring rates (1 deck and 1 card for
a visitor, 5 and 5 for Free, 50 and 50 for Pro) and counted `.apkg` imports
against them. Those two rules cannot both hold: a normal Anki deck is 500 to
5,000 cards, so a 50-cards-a-month Pro allowance can import a fragment and
never the deck, while an import that bypasses the rate makes the Free tier
unlimited — exporting an `.apkg` from Anki takes about thirty seconds.

## Decision

**The product is «بطاقات الاستذكار»: a member's own decks and cards, capped by
what they own, scheduled by FSRS, portable through `.apkg` in both directions.**

1. **One product in the family, not a second brand.** It is sold as
   «بطاقات الاستذكار» under رؤية رقمية, with its own tab and landing row, route
   `/cards`, and the family's plan membership. It seeds no content: every deck
   and card is created by its owner, who can edit and delete all of it.
2. **The cap is a ceiling, never a rate.** A visitor holds 1 deck and 5 cards;
   Free 5 and 100; Pro 50 and 10,000. The numbers are standing owned-item caps
   (`plan_limits.visitor_cap/free_cap/pro_cap`), enforced by the same trigger
   as every other owned item (ADR-0075). A monthly rate is rejected: it is a
   speed limit, not a paywall, and an import resets the clock in one request.
3. **Imports spend the ceiling.** An `.apkg` import, and a deck received by
   link, are subject to the receiver's ceilings exactly like hand-authoring.
   That closes the loophole without putting data portability behind Pro: every
   tier can import what it can own, and Pro's ceiling is Anki-sized.
4. **FSRS from the first grade.** The scheduler is FSRS with Again, Hard, Good
   and Easy, and every grade is written to an append-only
   `flashcard_reviews` row: the algorithm's later per-member optimisation, the
   statistics and the exported history all read that log. SM-2 is rejected as a
   model Anki itself has retired; it would create users to migrate.
5. **`.apkg` both ways, implemented fresh.** The container is a zip around a
   SQLite database; a reader and writer are written against the current schema,
   tested against current Anki and AnkiDroid. v1 maps text, basic and cloze
   notes; an imported image or audio field is dropped and reported rather than
   silently lost.
6. **Guest first, account on sign-in, merge additively.** A visitor's decks are
   device-local (ADR-0088's Local Store). Signing in adds them beside the
   account's decks, skips a card whose front and back already exist, keeps the
   later scheduling state per card and shows the result with an undo. There is
   no "replace?" dialog: it is where a guest's work is discarded.
7. **Sharing is a snapshot.** A share link copies a deck to the receiver's
   account; the sender's later edits do not propagate, and the receiver spends
   their own ceilings. Live collaborative decks are a different product and are
   not in scope.
8. **Web first.** The route and its states land on the site. The Android
   surface stays the document until a port passes `check:visual` — the same two
   measurements every other surface needs (ADR-0117, ADR-0118).

## Why not the alternatives

- **Monthly rates (the first draft).** Rejected: a rate limits how fast a free
  member arrives at unlimited, and one `.apkg` export from a free Anki install
  arrives immediately.
- **Imports that do not count, with the rate kept.** Rejected for the same
  reason from the other side: it gives unlimited cards to anyone who can make
  a zip.
- **Imports as a Pro-only feature.** Rejected: it sells access to a member's
  own data, which contradicts "you own your decks" and makes the migration
  story — the reason to build `.apkg` at all — the paywall.
- **SM-2.** Rejected: a simpler algorithm, but a deprecated one; the migration
  to FSRS would be owed on day one.
- **Seeded starter decks.** Rejected by the owner: the product forces no data,
  and an empty product is the honest state.
- **Native-first.** Rejected: a surface is switched on by measurement
  (ADR-0118), and there is nothing to measure before the page exists.

## Consequences

- The plan catalogue gains `flashcard_decks` and `flashcards`, and
  `private.owned_item_count` gains their branches in the same migration, or
  `get_owned_item_states` would fail the plan page for every account.
- The news quota's label changes from «بطاقات أخبار في الصفحة» to «عدد الأخبار
  في الصفحة»: بطاقات now names a product.
- The plan page draws a meter only for a key with rows, so the two new caps are
  invisible until the product is used.
- v1 cards are text: basic and cloze. Media authoring is out, and an imported
  media field is dropped with a report.
- The Android row in `docs/mobile/parity-plan.json` lands with the route, not
  before it: the plan refuses a surface the route matrix does not have.
- Notifications and reminders are not in v1.
