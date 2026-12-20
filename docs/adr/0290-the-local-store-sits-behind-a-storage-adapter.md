# The Local Store sits behind a storage adapter

**Status:** accepted 2026-12-20. Phase 0 of
[#2620](https://github.com/royaraqamia/royaraqamia/issues/2620); extends
[ADR-0028](0028-owned-data-is-local-first.md) and
[ADR-0029](0029-offline-writes-ride-an-outbox.md), and keeps the cold-start
rules of [ADR-0288](0288-the-cold-start-paints-from-a-bounded-native-boot-payload.md)
and [ADR-0289](0289-local-store-snapshots-ride-the-native-boot-payload.md).

## Context

Sensitive reads were sealed in the Keystore-backed native store and route
snapshots now ride its boot payload, but each Local Store product still owns a
per-identity IndexedDB database and talks to IndexedDB's API directly. That
couples every product store to the web backend, so a native encrypted store
cannot replace it without touching the products one by one.

## Decision

1. **One storage adapter contract.** `frontend/shared/local-store/adapter.ts`
   defines `LocalStoreAdapter`: named-store reads, atomic record/Outbox
   commits, deletes, clears, ordered Outbox pages and the closed no-op rule.
   The contract names no IndexedDB type.
2. **IndexedDB is the web adapter.** `indexeddb-adapter.ts` wraps the existing
   connection, lease, transaction and pending-cap code behind the contract.
   The web origin, older shells and the background drain keep their existing
   behaviour; `records.ts` and `outbox-access.ts` now orchestrate the mirror,
   subscribers and entry construction over the adapter instead of over a
   connection.
3. **An in-memory adapter proves the seam.** `memory-adapter.ts` implements the
   same contract, and one conformance suite runs against IndexedDB and memory.
   `native-adapter.ts` is the Phase 0 bridge skeleton: a narrow asynchronous
   delegation over a native partition, also exercised by the same suite over a
   fake bridge. It is not selected by the shell until Phase 1 ships the Kotlin
   side and its migration/export path.
4. **Notes is the vertical slice.** `NotesLocalStore` uses only the adapter
   operations, so it runs unchanged over the in-memory backend
   (`openWithAdapter`). Its existing typed API and hooks do not change.

## Consequences

- Products keep their typed stores, sync engines and React hooks; only the
  backend behind the shared record and Outbox layers changes.
- The remaining product-specific hand-rolled IndexedDB transactions stay on
  their existing connection path until each product is migrated behind the
  adapter in Phase 2.
- The native adapter skeleton is deliberately unwired: no boot, paint or
  security behaviour changes in this phase.
