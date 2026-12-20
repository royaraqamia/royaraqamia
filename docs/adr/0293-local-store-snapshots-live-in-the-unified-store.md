# Local Store snapshots live in the unified encrypted store

**Status:** accepted 2026-12-20. Phase 3 of
[#2620](https://github.com/royaraqamia/royaraqamia/issues/2620); amends
[ADR-0289](0289-local-store-snapshots-ride-the-native-boot-payload.md) and keeps
the first-paint contract of
[ADR-0288](0288-the-cold-start-paints-from-a-bounded-native-boot-payload.md).

## Context

ADR-0289 stored identity-scoped Local Store snapshots as `ls-snapshot:<route>`
rows inside the Keystore-backed `SensitiveReadCache` and carried them beside the
sensitive reads in the bounded boot payload. After Phase 2, every Local Store
product keeps its records and Outbox in the unified native encrypted
`EncryptedLocalStore`, so the snapshot rows were the one Local Store payload
still special-cased in the sensitive cache.

## Decision

1. **Snapshots use the unified store.** A bridge-capable bundled shell keeps an
   identity's route snapshots in its own `snapshots__<identity>` partition of the
   encrypted Local Store, in the `snapshots` record store keyed by route. The
   row holds the same verified envelope plus its stamp, sealed by the same
   session key holder. The web, older shells and the public scope keep their
   existing `localStorage` path.
2. **First paint reads the unified store directly.** Before the root mounts, the
   boot path reads the identity's snapshot partition through the encrypted Local
   Store bridge and fills the synchronous snapshot map. The `ls-snapshot:`
   special case is removed from the sensitive boot payload, and
   `SensitiveReadCache` no longer receives snapshot writes.
3. **Same bounds and lifecycle.** Snapshot size, version, trim passes and route
   rules are unchanged. Sign-out and key rotation already purge every Local Store
   partition for the leaving identity or the whole store, so snapshots follow the
   same lifecycle without a second purge path.

## Consequences

- The sensitive boot payload is back to sensitive reads only, while product
  screens still paint their last rows on a cold start from the unified store.
- The `RoyShellReadCache` bridge no longer carries Local Store snapshot rows;
  snapshots are written and hydrated through `RoyShellLocalStore`.
- Snapshot rows written by the previous sensitive-cache layout age out of that
  cache as disposable first-paint data; a screen rewrites its snapshot on its
  next paint.
