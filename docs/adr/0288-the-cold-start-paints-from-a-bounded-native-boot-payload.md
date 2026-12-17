# The cold start paints from a bounded native boot payload

**Status:** accepted 2026-12-17. Builds on
[ADR-0287](0287-the-app-is-one-shell-document.md) and keeps the live-truth
boundary of [ADR-0031](0031-server-owned-constraints-stay-online-only.md) and
the sealed store of
[ADR-0285](0285-the-key-holder-for-at-rest-protection-is-the-shells-keystore.md).
Work order: #2609.

## Context

One shell document keeps visited routes warm within a process, but a cold
process start still opens the Keystore-backed sensitive store asynchronously.
A route with saved sensitive rows can paint a skeleton until that read settles,
even though the device already holds the answer.

## Decision

1. **One bounded, versioned boot payload.** During boot the shell requests one
   `bootPayload` from `RoyShellReadCache` for the persisted identity. Native
   builds it from the same `SensitiveReadCache` rows a keyed read answers —
   most recently accessed first, schema version 1, at most 24 entries and
   384 KiB, with each row's shape version and `updatedAt` preserved.
2. **Memory only, before the root mounts.** The shell validates the payload and
   seeds the in-memory tier before `mountDocument` creates the React root. It is
   never written to `localStorage`, IndexedDB or disk; the sealed native store
   stays the single local source of truth and a sign-out clears it with the
   identity's partition.
3. **Paint is not authority.** A seeded row paints from the same web components
   with the same stale marker and still revalidates in the background.
   `revalidateBeforePaint` reads still ignore the payload, so authorization,
   payment, unlock and destructive actions require fresh server truth.
4. **The boot tier is measured.** First paints from the payload report the
   `bootstrap` tier in telemetry and diagnostics, so a device launch can tell
   the payload apart from memory, snapshot and durable hits.

## Consequences

- A cold start with cached sensitive rows paints them without a skeleton, and
  an offline revalidation keeps them on screen with the existing stale marker.
- Local Store IndexedDB rows kept their existing async hydration in this
  change; [ADR-0289](0289-local-store-snapshots-ride-the-native-boot-payload.md)
  extends the same payload to the Local Store snapshot rows.
- An older shell without `bootPayload`, the web origin and the browser keep the
  existing path unchanged.
