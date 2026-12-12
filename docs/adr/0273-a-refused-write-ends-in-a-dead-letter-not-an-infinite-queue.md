# 0273 A refused write ends in a dead letter, not in an infinite queue

Date: 2026-12-12

## Context

[ADR-0029](0029-offline-writes-ride-an-outbox-of-client-generated-ids-and-idempotent-upserts.md)
made one promise about a write the server refuses permanently: it is kept as
`failed` and surfaced, never dropped. That is right for the write — it is the
user's — and wrong as the whole answer, because the row then has no exit. Nothing
ever removes it, nothing expires it, and the drain skipped it on every run while
still reading it: the Android drain read the entire table, then read it again to
count it, at least 96 times a day (#1653). The cost of a drain was therefore the
lifetime count of refusals, and the pill's one number could only grow.

The write the rule protects is _recoverable_: it is a local row plus the intent
that would replay it. Keeping it forever does not make it more recoverable than
keeping it for the window in which a person can still see it and act — it only
makes the queue a log.

## Decision

- **A refusal is a state with a window, not a permanent condition.** An intent the
  server refused stays `failed` for 30 days: skipped by the drain, counted by the
  pill, retryable by a person. Past that it becomes `dead` — still on disk, still
  counted, still retryable, never attempted by any drain again.
- **A dead intent is discarded after 90 days, and that is the only delete of a
  row the server never accepted.** Retirement and discard never happen in the same
  pass, so every write is visible in `dead` at least once before it can go.
- **A manual retry restarts the clock.** The window is measured from `createdAt`,
  and a person re-arming the intent is a new queue entry for the same write, so
  `retryFailed` re-arms `failed` and `dead` alike and resets `createdAt`.
- **The terminal state is the same row, not a second table.** `status` is already
  a text column and `createdAt` already exists, so the dead letter costs no
  schema: no Room version bump in seven databases, no new store version in nine
  IndexedDB products, no migration test, and the payload stays where a support
  read and a retry can still reach it.
- **The drain reads pages and reports counts.** `seq > after LIMIT pageSize` in
  both engines, and the report comes from `COUNT(*) … WHERE status`. The bound is
  what makes those cheap: the queue is bounded by retention, so a count is a
  count over a bounded table, and an index would bound nothing.
- **The fixture is the contract.** `shared/fixtures/offline-writes/habitflow.json`
  pins the two windows, the page size, retirement, and the rule that a `failed`
  row is never discarded; both engines run those cases, so a divergence fails a
  suite instead of losing a write on one client.

## Consequences

- A user who ignores a refused write for ninety days loses it. That is the point:
  the alternative is a queue that grows for the life of the install, and the
  window is long enough that the loss is a decision they had the chance to make.
- The pill gains a state (`expired`) and two generated strings; the site and the
  app read the same copy source, so the sentence cannot drift.
- No migration, no index, no second table. What changes is the rule, the reads,
  and the words — not the schema.
- **Admission control is deliberately not in this change.** Refusing a new intent
  past a cap has to happen _before_ the write is applied locally, or the device
  shows a row that will never reach the server, and it needs a visible refusal in
  every screen that writes (seven products today). That is its own change with
  its own copy, and it would have turned a queue fix into a UX programme. The
  pending tail it would bound is still owed work, drains in pages, and is bounded
  by user activity rather than by refusals.
- `docs/mobile/two-clients.md`'s parity rule holds: the web engine and the app
  drain with the same windows, the same page size and the same terminal state.

## Alternatives rejected

- **A separate `outbox_dead` table.** Seven Room migrations, seven migration
  tests, seven committed schemas and nine web store versions for a guarantee the
  existing row already gives. It would make the dead rows cheaper to read and
  nothing else — and the bound, not the layout, is what makes reads cheap.
- **An index on `status`.** Bounds nothing: the table would still grow, and the
  count would still be a scan of the rows it counts.
- **Deleting `failed` rows.** Discards the write the Outbox exists to keep, and
  hides the one signal that a write is stuck.
- **Hiding the count on the pill.** The row stays; the user loses the only sign of
  it.
