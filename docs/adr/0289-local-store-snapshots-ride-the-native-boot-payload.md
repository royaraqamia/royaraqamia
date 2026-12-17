# Local Store snapshots ride the native boot payload

**Status:** accepted 2026-12-17. Extends
[ADR-0288](0288-the-cold-start-paints-from-a-bounded-native-boot-payload.md)
and keeps the per-route snapshot contract of #495.

## Context

ADR-0288 made the Keystore-backed sensitive rows seedable before the shell
mounts. Local Store product screens still relied on their route snapshots,
which on the bundled shell were synchronous but stored in plaintext
`localStorage`. A cold process start should paint those product rows from the
same bounded, identity-scoped native payload instead.

## Decision

1. **Identity-scoped snapshots live in the sealed store on native.** When a
   bridge-capable bundled shell writes a non-public route snapshot, it updates
   the synchronous in-memory snapshot map and seals the same envelope in the
   shell's `SensitiveReadCache` under `ls-snapshot:<route>` for that identity.
   The public scope stays in `localStorage`, because it is not identity-scoped
   and survives sign-out.
2. **The boot payload carries snapshot keys beside sensitive reads.** Native's
   existing bounded payload already walks the identity's rows, so no second
   native envelope is needed. The shell verifies each `ls-snapshot:` entry's
   version, route and envelope shape before seeding the synchronous snapshot
   map before the root mounts.
3. **Same bounds and lifecycle.** Snapshots keep their 32 KiB budget, trim
   passes, schema version, one-entry-per-route rule and sign-out purge; the
   native store owns the at-rest copy and the boot payload bounds what a cold
   start decrypts.

## Consequences

- Product screens backed by the Local Store paint their last rows on a cold
  start from the same React components without a skeleton, including offline.
- Native identity-scoped snapshots are no longer written to plaintext web
  storage; the web origin keeps its existing `localStorage` path.
- An older shell without the bridge, the web and the public scope keep the
  existing path unchanged.
