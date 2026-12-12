# 0275 The Outbox admits a write until it is full, then refuses it before the row

Date: 2026-12-12

## Context

[ADR-0273](0273-a-refused-write-ends-in-a-dead-letter-not-in-an-infinite-queue.md)
bounded the _refused_ tail of the Outbox — a permanent refusal retires to `dead`
after 30 days and is discarded after 90 — and deliberately left the other bound
open: how many writes the queue may hold at all. Its own text called that out as
"its own change with its own copy", because refusing a write is not queue
mechanics. Done right, it changes what a person sees at the moment they write, in
every product, on both clients.

Without it, a device that stays offline for a long enough stretch accumulates
pending intents with no ceiling: 25 public write methods across seven Room
databases and nine IndexedDB products, every one of them able to add a row. The
cost is not disk, it is delivery — a reconnect has to replay all of it before the
queue is empty, and the pill's count can grow to a number nobody can act on.

The obvious implementation is wrong in one specific way: checking the cap _after_
the local row is upserted, or separating the check from the write. A row on the
device whose intent was refused is exactly the lost write the Outbox exists to
prevent, and it would be invisible — the row paints, so the user believes it is
saved.

## Decision

- **The check runs inside the commit transaction, before the row.** One
  transaction, one decision: `countIntents(STATUS_PENDING) >= MAX_PENDING`
  refuses, and a refused write leaves **neither the row nor its intent**. On the
  web the count is a cursor read in the same readwrite transaction, with the write
  issued from the cursor's own success callback so no microtask boundary can let
  the transaction auto-commit between the read and the write.
- **Only `pending` counts.** A `failed` intent waits for a person and a `dead` one
  is terminal (ADR-0273); neither is work a drain still owes, so neither consumes
  a seat.
- **The cap is per store, and the number is the same in all seven.** A device-wide
  cap would make one product's queue depend on the others', and would let a chat
  session starve a habit list. Per store is the only bound that does not couple
  products; one number across them is what stops eight stores from drifting.
- **`MAX_PENDING = 200`: four drain pages, chosen by the drain's cost rather than
  by taste.** `PAGE_SIZE` is 50 and the drain pages, so a full queue drains in four
  round trips. The bound must also not fire on an ordinary day, and the busiest
  writer sets that number — a chat day, not a habit list. The fixture carries a
  representative offline day per product and both suites assert it stays under the
  cap, which is the evidence a taste number never has.
- **The refusal is visible by derivation, not by return value.** The pill already
  shows the pending count on every surface, so `pending >= MAX_PENDING` _is_ the
  refusal state: both clients render one generated sentence from
  `shared/copy/sync-status-pill.json` (online, or beside the offline line) and
  offer the retry that drains. A write method may also return the refusal — the
  DAOs return `WriteOutcome` and repositories answer `null`/`false` — but no
  screen has to handle it for the user to see it. That is deliberate: 25 call
  sites that each have to remember a new return value is 25 chances to lose the
  message.
- **A bulk write is one intent and is admitted whole.** The repo already models a
  bulk action as one replay (`LinksnapDatabase.commitLinks`, #942); the cap counts
  intents, so a bulk write is refused all-or-nothing and never splits a change
  set.
- **Re-homing an existing intent is not a new write.** A guest claim writes
  intents it already owns and a pull applies rows the server already has; neither
  can grow the queue beyond what the device was carrying, so neither is refused.

## Consequences

- A device at the cap refuses a write with a visible reason, and nothing is
  written — the row the user was typing stays on the screen, not half-committed.
  The queue stops at N instead of growing, and the count the pill shows is bounded.
- The pre-write count is a scan of the queue, which is cheap **because** the cap
  bounds it: at most `MAX_PENDING` rows in the store being written. No index and
  no migration — `countIntents(status)` already existed in all seven DAOs and the
  web store needs no schema change for a cursor read.
- The sentence is one generated string for both clients, gated by `check:copy`
  and `check:parity`; a rewritten label is not a broken pill.
- A position save at the cap (Quran) is not reported per page turn: the pill
  already says it, and a second sentence on every scroll would be noise. A
  bookmark tap answers the refusal instead.
- `docs/mobile/two-clients.md`'s parity rule holds: same number, same rule, same
  words, run by the same fixture.

## Alternatives rejected

- **Refusing at the intent insert (after the row upsert).** Leaves a local row
  with no intent: the row paints as saved and never reaches the server.
- **A device-wide cap across products.** Couples eight stores to each other, and
  makes one product's traffic decide another's writes.
- **A global `pending` cap of one page (50).** Fires on an ordinary chat day, and
  turns a reconnect into a game of refusing writes the user already made.
- **A throw from the write method.** A full queue is an expected state a person
  can leave by syncing, not an error; an exception would either crash a Compose
  coroutine or be swallowed by a `runCatching` that was written for something
  else.
- **Per-screen copy on each of the seven writing surfaces.** One fact, one string,
  one gate. Seven duplicates are seven chances to drift and seven translators for
  a sentence that says the same thing everywhere.
