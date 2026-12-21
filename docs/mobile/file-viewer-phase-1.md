# The device file viewer: Phase 1 report

**Status:** Phase 1 native slice landed 2026-12-21. The owner waived the Phase 0
device gates on 2026-12-21; the device checks remain gates on the phases that own
media, PDF, document, APK and performance behaviour. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md).
Work order: [file-viewer.md](file-viewer.md).

## What shipped

- **OS entry point.** `FileViewerActivity` is exported with curated `content`
  filters for the Phase 1 image and text classes, plus `ACTION_SEND` and
  `ACTION_SEND_MULTIPLE`. Static shortcuts open the file picker and viewer
  settings from the launcher. `AnyFileViewerActivity` is an `activity-alias`
  with `*/*` filters and `android:enabled="false"`; the settings switch toggles
  it with `PackageManager.setComponentEnabledSetting` and never prompts for
  default-handler status.
- **Validation and classification.** `ViewerIntents` accepts only `content://`
  URIs with a non-blank authority and no loose whitespace, rejects
  `file://`/`http(s)`/resource URIs, caps a share at 50 files and reads only
  normalised fields; the resolver enforces the actual grant. `ViewerFormat`
  classifies by extension, MIME hint and magic bytes; image signatures win over
  misleading names and a binary header (NUL or control bytes) cannot enter the
  text renderer. Future classes (PDF, audio, video, documents, office, APK) are
  recognised but show the Phase 1 fallback until their own phases add them.
- **Native Compose screens.** A single Compose shell draws loading, error,
  settings and content states with edge-to-edge insets, `BackHandler` editing
  interception and `singleTop`/`onNewIntent` for an already-running viewer. It
  has Arabic and English resources (including a localised recents plural),
  Arabic-first RTL and English LTR, and System/Light/Dark viewer themes from
  generated tokens, with system-bar icon contrast following the chosen theme.
  The app shell keeps its Arabic dark palette; only the viewer switches.
- **Images.** Coil 3.4.0 draws local `content://` images with loading, retry
  and error states, pinch/double-tap zoom and pan, a swipe gallery when every
  shared item is an image (single-finger pager swipes stay with the pager until
  zoomed), tap-to-hide chrome, and the fallback screen for unsupported image
  data. TIFF/HEIC/AVIF and RAW still depend on the platform decoder and honest
  failure states; no unvetted native decoder was added.
- **Text and `.env`.** Text is shown read-only in a monospace selection view
  with a 2 MiB / 2,000-line display bound and truncation notice. `.env` values
  are masked by default; Reveal/Hide works in view mode. Edit opens an explicit
  editor with Save/Cancel, no autosave, a 512 KiB editable bound, original-byte
  backup/restore on failed in-place writes, and Save As when the provider gives
  no write access or cannot truncate. Cancelling or saving an edit returns to
  the masked view. `FLAG_SECURE` is set before an `.env` content state is
  published and clears when leaving it.
- **Actions and settings.** Share, Save a copy, Open in another app (excluding
  the viewer's own components), Copy for text, retry on load/decode errors, and
  File info with size/date in the viewer language. Settings hold language,
  theme, the universal alias and Clear recent files. Recents are stored only in
  `noBackupFilesDir/viewer`, capped at 50, deduplicated by SHA-256 identity
  (raw content URIs are never written), and never contain `.env`, APK or
  credential-like names; no file bytes are copied into them. Returning from the
  settings activity refreshes the viewer's language, theme and counts.
- **No new permissions.** The built manifest adds no storage, media-library,
  all-files or package-query permission. The viewer does not use the app's
  Capacitor WebView, session, cookies or AppGraph.

## Phase 0 corrections carried into this phase

- **Coil pin is 3.4.0, not 3.7.0.** Coil 3.7.0 and 3.6.x AARs declare
  `minCompileSdk=37` and are refused by this app's compileSdk 36; Coil 3.5.0
  pulls Kotlin stdlib 2.4.0 metadata, which the repository's Kotlin 2.2.20
  compiler cannot read. Coil 3.4.0 (compileSdk 35, Kotlin 2.3.10 metadata)
  compiles here. The old Coil 2.7.0 dependency was unused native code and is
  removed. Revisit 3.7+ when the app moves to compileSdk 37 / Kotlin 2.4.
- **Curated filters cover Phase 1 classes only.** Image and text MIME filters
  are declared now. Media, PDF, HTML/Markdown/Office and APK filters belong to
  Phase 2, 3 and 4, so those types remain reachable through the opt-in universal
  alias or the in-app picker and show the honest fallback until then.
- **Token generator now emits `DesignTokens.LightColors` and
  `RoyLightColors`.** The dark shell outputs are unchanged; the existing token
  test that asserted Kotlin stayed dark was updated to assert both generated
  palettes.
- **`material-icons-core` 1.7.8** supplies only the back and overflow glyphs;
  the rest of the viewer chrome is Material components and text.

## Verification

- `:app:compileDebugKotlin` and `:app:assembleDebug` pass on JDK 21 / SDK 36 /
  Gradle 8.14.3. Debug APK: 46,593,408 bytes (Phase 0 debug baseline
  42,993,789 bytes; the delta is the Coil 3 and icon dependencies in an
  unminified debug build, not release-size evidence).
- Viewer JVM suite: 33 tests, 0 failures, covering format signatures, binary
  refusal and misleading names; intent validation, caps and URI authorities;
  recents/settings/sensitivity and hashed identities; `.env` masking and edit
  bounds; locale resolution and ASCII output; Robolectric provider
  load/save/Save-As round-trips, permission loss and the 2 MiB stream cap; and
  the universal-alias toggle. `ThemeTest` (14 tests) also pins the light
  palette mapping and AA text contrast.
- Token generator suite: 44 tests pass (`generate-tokens.test.mjs`).
- `check:tokens`, `check:copy`, `check:parity`, `check:digits` and
  `check-arabic-order` pass.
- Manifest inspection of the debug APK confirms the exported viewer, disabled
  universal alias, curated filters and no new storage permissions.
- Formatter, ASCII-digit and Arabic-order checks are part of the PR gate.

## Deliberately not in Phase 1

- Media playback, PiP, background audio service, PDF engine and the hardened
  document WebView are Phases 2 and 3.
- Local Office preview, HTML Safe/Web mode and the full Markdown reader are
  Phase 3. Until then those types show the fallback with Share/Open elsewhere.
- APK inspection and the system-installer flow are Phase 4.
- Folder browser, folder grants, explicit remote URL opening, offline download
  shelf, print, keyboard/mouse polish and the complete adaptive large-screen
  pass are Phase 5.
- The in-app React viewer is untouched; convergence is Phase 6.
- No device or emulator was available on the VPS. The owner waived the Phase 0
  device gates to proceed; on-device screenshots, TalkBack, OEM chooser,
  install and performance checks stay open for their owning phases and the
  release gate.
