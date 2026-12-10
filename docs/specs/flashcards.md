# Flashcards — plan

«بطاقات الاستذكار» is a member's own decks of cards, scheduled by spaced
repetition. It is the AnkiDroid idea as a tenth product in the family: not an
Anki client, not a seeded library, and not a second brand — a plain product
under رؤية رقمية where the member writes what they want to remember and the
product decides when they see it again.

Two rules shape everything below. **Every deck and card belongs to its member;
nothing is seeded and every row can be edited and deleted.** **The cap is what
a member owns, never how fast they may add it** — a monthly rate is bypassed by
one `.apkg` export.

The decision is [ADR-0259](../adr/0259-flashcards-are-user-owned-decks-on-fsrs.md).
This file is the work order: vocabulary, schema, the cap table, the scheduler,
the surfaces and their states, the import/export mapping, the sync and merge
rules, the gates and the phases.

## Status

Accepted (2026-12-09). Phases 1-4 landed in #2301, #2308, #2310 and #2313. Phase
5 landed in #2321 and #2334: the `.apkg` reader and the one-transaction import,
then the writer and the export action on the deck view, built on the device so a
guest's deck never leaves it. Phase 6 landed in #2317: `deck_shares`, the public
preview and the copy. The Android port follows; its surface stays the document
until a port passes `check:visual` (ADR-0117, ADR-0118).

## Vocabulary

| Word          | Means                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------ |
| **deck**      | `public.flashcard_decks`: a member's grouping of cards; the thing a share link copies      |
| **flashcard** | `public.flashcards`: one reviewable unit, basic (front/back) or cloze (`{{c1::…}}`)        |
| **review**    | one graded encounter, Again/Hard/Good/Easy, appended to `public.flashcard_reviews`         |
| **due**       | the card's `due_at` is at or before now; the review queue is every due card, nothing else  |
| **FSRS**      | the scheduler: stability and difficulty per card, updated by each grade                    |
| **`.apkg`**   | Anki's container: a zip around a SQLite database, plus a media map; read and written fresh |
| **ceiling**   | the most a plan may own: 1/5/50 decks and 5/100/10,000 cards for visitor/Free/Pro          |

_Avoid_: note (Anki's unit; ours is the flashcard), package (means the APK here),
repetition (the algorithm is FSRS), card alone where it could mean a news card
or a plan card.

## What exists today

| Piece                    | Where                                                                       | Reused how                                                        |
| ------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| The plan caps            | `plan_limits`, `private.owned_item_count`, `private.enforce_owned_item_cap` | Two new keys, one new branch each, the shared create-time trigger |
| The cap catalogue        | `backend/loaders/plans.ts`, `shared/contracts/plans.constants.ts`           | Two rows and two visitor mirrors; the news label rename           |
| The guest local store    | `frontend/shared/local-store/*` (ADR-0088)                                  | Decks and cards in the same identity-scoped bucket as notes       |
| The owned-row sync shape | `notes` (ADR-0092): client id, tombstone, LWW on `updated_at`               | The same shape for decks and cards; reviews are append-only       |
| Auth and the session     | `backend/middleware/session.ts`, `AppProviders`                             | Sign-in turns a guest bucket into an account claim                |
| The pricing page         | `app/pricing/page.tsx`, `frontend/ui/plans/pricing-view.tsx`                | No new price: Pro is the existing membership                      |
| The port gate            | `perf/surfaces.json`, `docs/mobile/screens.json`, `parity-plan.json`        | The route is registered as `document` when it lands               |

## What is added

### Schema

Three tables. Decks and cards are owned items with tombstones; reviews are
append-only evidence. Every row is owner-only under RLS, and the deck/card
reference carries the owner, so the database itself refuses a card filed under
someone else's deck.

```sql
create table public.flashcard_decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid,
  title text not null default '' check (char_length(title) <= 200),
  description text not null default '' check (char_length(description) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_updated_at timestamptz not null default now(),
  unique (id, user_id)                 -- the owner travels in the card's reference
);

create table public.flashcards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  deck_id uuid not null,
  client_id uuid,
  kind text not null default 'basic' check (kind in ('basic', 'cloze')),
  front text not null default '' check (char_length(front) <= 10000),
  back text not null default '' check (char_length(back) <= 10000),
  state text not null default 'new'
    check (state in ('new', 'learning', 'review', 'relearning')),
  due_at timestamptz,
  stability double precision,
  difficulty double precision,
  scheduled_days integer not null default 0,
  learning_steps integer not null default 0,
  reps integer not null default 0,
  lapses integer not null default 0,
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_updated_at timestamptz not null default now(),
  foreign key (deck_id, user_id)
    references public.flashcard_decks (id, user_id) on delete cascade,
  unique (id, user_id)
);

create table public.flashcard_reviews (
  id uuid primary key default gen_random_uuid(),   -- client-minted: a replay is the same grade
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null,
  client_id uuid,
  rating smallint not null check (rating between 1 and 4),
  state_before text not null,
  state_after text not null,
  elapsed_days integer not null default 0,
  scheduled_days integer not null default 0,
  stability double precision,
  difficulty double precision,
  reviewed_at timestamptz not null default now(),
  foreign key (card_id, user_id)
    references public.flashcards (id, user_id) on delete cascade
);
```

Indexes: `(user_id, server_updated_at)` for the pull, `(user_id, updated_at desc)`
for the deck list, `(user_id, due_at)` partial on live cards for the queue,
`(deck_id, updated_at desc)` for the deck page, and `(card_id, reviewed_at)` for
the card's history. Decks and cards wear `touch_server_updated_at`; reviews do
not (they are immutable).

`public.record_flashcard_review` is the one write that must not split: it
inserts the review with `on conflict (id) do nothing`, and only when that row is
new does it move the card, in the same transaction. A replayed grade answers
false and changes nothing, which is what makes the Outbox safe.

### The cap table

| Item       | Visitor | Free | Pro    |
| ---------- | ------- | ---- | ------ |
| Decks      | 1       | 5    | 50     |
| Flashcards | 5       | 100  | 10,000 |

The numbers are `plan_limits` rows, so the pricing page, the plan page and the
trigger read one source (ADR-0093). A live row keeps its slot when a plan
lapses; the member keeps the data and cannot add more. Reviews are never capped
on any tier: the product's value depends on the daily loop, and charging for it
would charge for the habit the product teaches.

The rename is part of the same migration: the news quota was «بطاقات أخبار في
الصفحة», which now reads as a product name. It becomes «عدد الأخبار في الصفحة».

### The scheduler

FSRS over four grades. A new card enters `learning` on its first grade; FSRS
returns the next `due_at`, `state`, `stability`, `difficulty`, the interval in
days and the learning-step cursor, and the grade is written to
`flashcard_reviews` in the same transaction as the card update. Default desired
retention is 0.90; per-member parameters are a later optimisation over the same
log, never a second store.

The client schedules offline; the server re-schedules from its own stored copy
when the grade reaches it, so a replayed review never applies a stale interval
and a second device always pulls the state the log supports.

The review queue is every live card with `due_at <= now()`, ordered by
`due_at`, plus the day's new cards in creation order. v1 has no daily new-card
limit (there is no rate cap), no leech handling and no custom study. A card is
suspended only by being deleted; there is no separate `suspended` state.

Basic and cloze are the two kinds:

- **basic** — `front` is the prompt, `back` the answer.
- **cloze** — `front` carries `{{c1::answer}}` (and `{{c2::…}}`); at save time the
  service fans the note out into one card per cloze index, so the review queue
  never has to split a card mid-session. `back` may hold an explanation.

### Surfaces

Web first, all under `/cards`:

| Route                       | What it is                                                                |
| --------------------------- | ------------------------------------------------------------------------- |
| `/cards`                    | The deck list: title, due/new counts, create; `?deck=<id>` opens one deck |
| `/cards?deck=<id>`          | One deck: its cards, add/edit/delete, rename/delete, start review         |
| `/cards?deck=<id>&review=1` | The session: prompt, reveal, four grades, progress, the summary           |
| `/cards/import`             | The `.apkg` picker, the mapping report and the ceiling refusal (phase 5)  |
| `/cards/shared/[token]`     | A shared deck's preview and "add to my decks" (phase 6)                   |

Every surface has four states: empty (nothing authored), populated, at the
ceiling (the refusal names the number and the upgrade), and offline (reads and
grades queue; the ceiling is checked from the cached caps). The deck and card
editors keep the product's `no forced data` promise: create, edit, delete and
delete-forever are all present.

The tab is «بطاقات الاستذكار» in the family's navigation and landing row. The
Android surface is registered in `perf/surfaces.json`, `docs/mobile/screens.json`
and `docs/mobile/parity-plan.json` as `document` in the same change that adds
the route, with the reason that the page is the deliverable until a port passes
`check:visual`.

### Import and export

`.apkg` is a zip holding `collection.anki2` (SQLite), the zstd frame in
`collection.anki21`, a `media` map and the media files. The reader is ours: a
read-only SQLite reader for the two tables the import needs, and `node:zlib` for
the zstd member, with no Anki source, asset or mark and no database engine in the
bundle. Its fixtures are packages written by the real SQLite engine in Anki's
schema; a package exported by an installed Anki or AnkiDroid is the round trip no
fixture can stand in for, and the export half (phase 5) is what closes it.

Import rules:

- A basic note becomes a `basic` card: field 1 to `front`, field 2 to `back`.
- A cloze note becomes one `cloze` card per `{{cN::…}}`, with the marker kept.
  Each card keeps its own marker and prints the note's other clozes as their
  answers, which is how Anki reads the same note; without it two clozes would be
  two identical cards whose prompt hides both answers.
- A note type with more than two meaningful fields keeps the first two and
  reports the rest.
- Images and audio are dropped in v1 and counted in the report; the import
  never fails because of a media file.
- The cards land in a new deck named after the file; a name collision appends
  a number rather than merging two decks.
- The whole import is one transaction against the ceiling: if the deck or the
  cards would exceed it, nothing is written and the refusal names the number.
- Import is a signed-in action. A visitor holds one deck and five cards, so a
  real package is a refusal by definition; and reading the package on the server
  is what lets the deck and its cards land together instead of as a thousand
  Outbox intents replayed one request at a time.
- The device mints the deck's id before it uploads, so a retried upload finds the
  deck its first attempt wrote and writes nothing twice.

Export rules:

- A deck becomes a zip with a `collection.anki2`, a `media` map (empty in v1)
  and the deck's notes/cards, including scheduling fields so an import back
  keeps the progress.
- Review history is exported on the full-collection path, not the deck path;
  the deck path carries the current state, which is what a returning user needs.
- The export is offered on every tier; it is the member's own data.
- The file is built on the device, from the Local Store, for a guest and a member
  alike: nothing is uploaded, so the way out needs no account and no server read.
- Text only. The product holds no media, and the package carries an empty media
  map rather than a promise it cannot keep.

### Sync and merge

A guest's decks live in the Local Store under the guest identity, exactly like
notes (ADR-0088). Signing in claims that bucket additively:

1. Every guest deck is inserted as a new deck; a card whose `front` and `back`
   both match a card in the account's deck of the same title is skipped.
2. Per card, the later `updated_at` wins; the card carries the current schedule.
   Reviews are not pulled in v1 — each device keeps the log it wrote, and the
   server's copy is what a later optimisation reads.
3. The claim reports "N decks, M cards added" with an undo that tombstones the
   imported rows for 30 days.

The server is the pull cursor: `server_updated_at` is clamped by the shared
trigger, so a device with a fast clock cannot win every conflict forever. A
delete is a tombstone and syncs like any other edit; a hard delete exists only
for account deletion and the cascade.

### Sharing

A share link is a snapshot, not a collaboration. Creating one writes a
`deck_shares` row (phase 6) with the deck's content and a random token; the
preview is public, and adding it copies the deck into the receiver's account or
guest bucket, spending the receiver's ceilings. Editing the source afterwards
does not change what the link holds. Revoking the link removes the preview and
leaves already-copied decks alone.

The row is one per deck (`unique (user_id, deck_id)`), so pressing share again
rotates the token of the same row instead of accumulating snapshots; the count
is therefore bounded by the deck ceiling, not by how often a member taps share.
The token is 24 random bytes as base64url (32 characters). The table is
owner-only with no grant to `anon`; the public read is `deck_share_preview`, a
security-definer function that takes the token and returns the title,
description, count and cards — never the owner. A revoke keeps the row as a
tombstone with its content wiped. `copy_deck_share` writes the deck and its
cards in one transaction under the receiver's identity, so the create-time cap
trigger prices the copy against the receiver and a refusal leaves no partial
deck. The preview route is registered as the separate `flashcards-shared`
surface in `document` state: a share link is a web address opened in the
document.

## Gates

Per phase: `typecheck`, `lint:fix`, `format`, `check:digits`, `check:arabic`,
and the tests the diff reaches. The schema phase also runs `check:migrations`,
`check:migrations:safety` and `check:migrations:grants`; the route phase runs
`check:plan` and `check:surfaces`. `check:visual` is not a gate until there is a
native port to measure. The full suite is CI's.

## Phases

1. **Foundation (#2301).** ADR-0259, this plan, the three tables, RLS,
   triggers, the two cap rows, the quota rename. No route, so the surface list
   is untouched.
2. **The engine (#2308).** The contracts, the FSRS module, the deck/card and
   review endpoints, the review transaction and the server-side re-schedule.
3. **The store (#2310).** The Local Store, the pull/flush transport, the guest
   claim and the background drain. No surface yet.
4. **The surface (this change).** `/cards`, the deck and card editors, the review
   session, the route registration in the surface matrix and the port plan as
   `todo`.
5. **Migration.** `.apkg` import and export, the mapping report, the ceiling
   refusal, round-trip tests against Anki and AnkiDroid.
6. **Sharing.** `deck_shares`, the preview, the copy and the revoke.
7. **Android.** A port only if the two measurements pass; until then the page
   is the app (ADR-0118).

## Open items

- Notifications and reminders: not in v1.
- Media authoring (images, audio): not in v1; imported media is dropped with a
  report.
- Custom note types and templates: not in v1; basic and cloze only.
- Per-member FSRS optimisation: after enough reviews exist, from the same log.
- The Pro price is not a new number; it is the existing membership.
