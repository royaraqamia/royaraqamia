# The unified store owns the background drain

**Status:** accepted 2026-12-20. Phase 3 of
[#2620](https://github.com/royaraqamia/royaraqamia/issues/2620), after
[ADR-0291](0291-local-store-data-lands-in-the-shells-encrypted-store.md).

## Context

Phase 2 moved every Local Store product's records and Outbox into the unified
encrypted Local Store, but the background drain still summed two sets of
queues in `AppGraph`: the old per-product Room outboxes of the hidden native
ports and the encrypted product outboxes. A bridge-capable bundled shell also
still loaded `bundle-drain.js` to drain legacy IndexedDB queues, even though
its products now open the native store instead.

## Decision

1. **Only the unified encrypted store is drained by the app.** `AppGraph`'s
   worker drain and status count only the `EncryptedProductOutbox` instances;
   the legacy per-product Room repositories stay compiled for the hidden native
   ports but no longer sit on the active shell's background path. The worker's
   stale pull of the old HabitFlow Room store is removed with it.
2. **The legacy IndexedDB bundle drain stays for older shells only.** The
   bundled document's drain trigger returns without loading `bundle-drain.js`
   when `RoyShellLocalStore` is present — the native WorkManager drain owns
   those queues. Web service workers and shells without the bridge keep the
   existing IndexedDB path.
3. **The web adapter is unchanged.** IndexedDB remains the web origin's Local
   Store backend and the fallback for older shells; only the duplicated
   background paths in the current bundled shell are retired.

## Consequences

- A queued write in the current app has one background drainer and one status
  source, independent of the hidden native screens' Room stores.
- The hidden ports' deletion remains the separate decision recorded in
  ADR-0281; until then their repositories and foreground screen drains compile
  and test unchanged.
