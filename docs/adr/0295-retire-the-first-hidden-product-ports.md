# Retire the first hidden product ports

**Status:** accepted 2026-12-20. Phase 3 cleanup of
[#2620](https://github.com/royaraqamia/royaraqamia/issues/2620), after
[ADR-0281](0281-the-android-app-ships-the-bundled-web.md) (the bundled web is
the app's only UI; the hidden ports' deletion is a separate decision) and
[ADR-0294](0294-the-unified-store-owns-the-background-drain.md).

## Context

The Local Store products now keep their durable data in the unified native
encrypted store, but five product ports — HabitFlow, SpendTrack, LinkSnap,
Notes and Quran — still compiled their old Kotlin screens, per-identity Room
databases, repositories and duplicate native Outboxes. None of those screens
could be shown (`NATIVE_SURFACES_VISIBLE = false`), and the unified store already
serves their data to the bundled web UI.

## Decision

1. **Delete the hidden product ports and their duplicate device stores.** The
   Kotlin UI packages and Room databases/repositories for HabitFlow, SpendTrack,
   LinkSnap, Notes and Quran, their visual/copy/parity rows and their native
   tests are removed, along with the shell's hidden route branches and the
   `AppGraph` wiring for those old stores.
2. **Keep what the web shell still uses.** The shared Kotlin write transports
   (`HabitWriteTransport`, `SpendtrackWriteTransport`, `LinksnapWriteTransport`,
   `NotesWriteTransport`, `QuranWriteTransport`), the LinkSnap password cipher
   and the encrypted background outboxes stay, so the bundled web shell's
   queues keep draining. The bundled web UI, its React components, generated web
   copy, Capacitor bridges and Local Store bridge are untouched.
3. **Keep the record honest.** `docs/mobile/screens.json`,
   `docs/mobile/parity-plan.json`, `docs/mobile/parity.json`,
   `docs/mobile/visual-gate.json` and the shared copy sources mark these surfaces
   as document/web-only; the generated web copy modules are byte-for-byte
   unchanged.

## Consequences

- Five more hidden storage stacks and their tests leave the APK and the JVM
  suite; the app's only durable product source remains the unified encrypted
  Local Store.
- The remaining hidden ports (Chats, Community/BlogPress and the non-product
  Compose screens) are retired separately under the same boundary.
- Web UI behaviour and the web origin's IndexedDB adapter path are unchanged.
