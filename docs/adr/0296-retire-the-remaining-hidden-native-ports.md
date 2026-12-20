# Retire the remaining hidden native ports

**Status:** accepted 2026-12-20. Final Phase 3 cleanup of
[#2620](https://github.com/royaraqamia/royaraqamia/issues/2620), after
[ADR-0281](0281-the-android-app-ships-the-bundled-web.md) (the bundled web is the
app's only UI), [ADR-0294](0294-the-unified-store-owns-the-background-drain.md)
and [ADR-0295](0295-retire-the-first-hidden-product-ports.md).

## Context

After the first five product ports retired, the APK still compiled the remaining
hidden Compose screens and their duplicate device plumbing: Chats, Community and
BlogPress drafts, the assistant, account/profile/plans/MCP/admin/athkar/rates/
verify/scan/news/notifications, the home and shell chrome (tab bar, top bar,
services sheet, back control and notification bell), plus the debug workbench.
Every one sat behind `NATIVE_SURFACES_VISIBLE = false`, so no member saw them;
the bundled document already drew every route and the unified encrypted Local
Store already served the products the web writes.

## Decision

1. **Delete the remaining hidden ports and their duplicate stores.** The Kotlin
   UI packages, their Room databases, repositories, editors, snapshots,
   `IdentityScopedStore`/`PublicSnapshotStore`, shell frame/chrome drawing,
   `NativeSurfaces`, the debug workbench, their JVM/visual tests and their copy,
   icons and visual evidence are removed. `ShellActivity` now only owns document
   handover, update gate, provider callback and deep links.
2. **Keep what the bundled web still uses.** All shared native write transports
   (`BlogpressWriteTransport`, `ChatsWriteTransport`, `FlashcardsWriteTransport`,
   `HabitWriteTransport`, `SpendtrackWriteTransport`, `LinksnapWriteTransport`,
   `NotesWriteTransport`, `QuranWriteTransport`), the LinkSnap password cipher,
   the unified encrypted Local Store, its background outbox drain and the shell
   bridges stay. `ShellConfig` and `BrowserEscape` retire with the native screens
   they could switch; `CustomTab` stays for the shell's external-browser path.
3. **Retire dead generated Kotlin and keep the gates ready for a future port.**
   `LucideVectors` becomes an empty generated object, and `CurrencySymbols`,
   `ProfileCoverPalettes` and `NotificationsRoutes` are no longer generated. The
   parity, plan and visual checks accept an empty native set and fail any future
   port that lacks its gate rows and measurements.
4. **Leave the bundled web UI untouched.** `frontend/**`, `app/**`, `public/**`,
   `app-native/**`, the Capacitor bridge, Local Store web adapter, auth, update
   and push paths and all generated web modules keep their bytes.

## Consequences

- No Compose screen, Room product database or duplicate native repository
  remains in the APK; the encrypted Local Store and its outbox are the only
  native product storage.
- All 45 surface rows are web-only (`document`, `todo` or `blocked`), with zero
  ported components and zero visual-gate surfaces.
- Web UI behaviour, offline migration and background draining are unchanged.
