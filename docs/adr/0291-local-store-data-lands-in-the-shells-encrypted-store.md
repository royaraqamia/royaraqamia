# Local Store data lands in the shell's encrypted store

**Status:** accepted 2026-12-20. Phase 1 of
[#2620](https://github.com/royaraqamia/royaraqamia/issues/2620), after
[ADR-0290](0290-the-local-store-sits-behind-a-storage-adapter.md). Keeps the
Local Store and Outbox contracts of [ADR-0028](0028-owned-data-is-local-first.md)
and [ADR-0029](0029-offline-writes-ride-an-outbox.md) and the Keystore holder of
[ADR-0285](0285-the-key-holder-for-at-rest-protection-is-the-shells-keystore.md).

## Context

ADR-0290 put the Local Store behind a backend-neutral adapter and proved Notes
over the in-memory adapter. The bundled WebView still kept Notes in IndexedDB,
in plaintext, with a JS-only Outbox; a write queued while the app was closed was
not reachable by the native drain. The Keystore-held cipher and the native SQLite
layer already existed for sealed sensitive reads.

## Decision

1. **One native encrypted store.** `EncryptedLocalStore` (`store/local/`) keeps
   every product and identity partition in one app-private SQLite database,
   sealing each record and Outbox entry with the session key holder's cipher.
   Associated data binds a record to its partition, store and key, and an Outbox
   entry to its partition and `seq`; a copied ciphertext fails to open and a
   refused seal leaves nothing written.
2. **A narrow asynchronous bridge.** `ShellLocalStoreBridge` exposes
   `window.RoyShellLocalStore` only on the bundled origin with the same callback
   shape as `RoyShellReadCache`. TypeScript's `openShellNativeLocalStoreAdapter`
   answers the Phase 0 adapter contract over that bridge; the web origin and
   older shells keep IndexedDB.
3. **Notes is the first migrated product.** `NotesLocalStore.open` selects the
   native adapter on a bridge-capable bundled shell and copies an existing
   IndexedDB Notes partition once through `migrateLocalStoreToAdapter`: records,
   meta and Outbox keep their keys and `seq`, a versioned marker lands only after
   the copy succeeds, and the IndexedDB source is cleared after the marker. An
   interrupted copy resumes idempotently; a failed copy leaves the IndexedDB
   path intact.
4. **The same lifecycle and background drain.** Sign-out/account switch clears
   the leaving identity's native Local Store partitions through the shared
   session; key rotation drops the store with the sensitive cache;
   `EncryptedNotesOutbox` feeds the unified encrypted Notes queue into the
   existing WorkManager `drainOutbox` path while the document is closed. Guest
   queues stay undrained until sign-in claims them.

## Consequences

- Notes rows and Outbox entries are encrypted at rest in the bundled app and
  survive kill/relaunch; the boot-payload snapshot contract is unchanged.
- Other Local Store products, their hand-rolled IndexedDB queries and the legacy
  native product stores remain on their current paths until each migrates in
  Phase 2.
- Cold-start/storage/battery measurements on a device remain part of the
  owner's phone pass before a wider product rollout.

## Amendment — 2026-12-23: large sealed records

A chat video can be up to 25 MB, and its sealed `media` row exceeds Android's
2 MB `CursorWindow` limit. `SqliteLocalStorePersistence.getRecord` and
`listRecords` now read sealed values with `SQLiteStatement.simpleQueryForString`
(the cursor reads only the small key list), and Chats mirrors each media row's
small metadata under `meta` (`media:<key>`) so the quota, retention and cleanup
sweeps never load attachment blobs. Blob rows are fetched only by `getMedia` for
the one attachment being shown or uploaded.
