# The device file viewer: Phase 0 report

**Status:** desk audit complete 2026-12-21; owner approval and device gates remain open. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md). Work order:
[file-viewer.md](file-viewer.md). This report records what was actually run on this VPS, what was
audited from published artifacts, and what could not be measured without a device.

## What ran

- **Toolchain available:** JDK 21 at `/home/deploy/toolchain/jdk-21.0.13.1+2`, Android SDK platform
  36 and build-tools 36.0.0 at `/home/deploy/toolchain/sdk`, Gradle 8.14.3 through the repository
  wrapper.
- **No device or emulator:** `adb devices` was empty; `~/.android/avd` did not exist and the SDK has
  no emulator binary. No release keystore is present on this VPS. Device, PiP/background playback,
  WebView and release-size gates remain owner/device work.
- **Baseline debug build:** `:app:assembleDebug` succeeded in 2m 34s with the pre-existing
  dependencies and the worktree's empty bundle assets; the debug APK was 42,993,789 bytes
  (41.0 MiB). It is not comparable to the production release APK (no R8, no bundled documents,
  four ABIs).
- **Baseline unit tests:** `:app:testDebugUnitTest` ran 391 tests; 389 passed and two
  `ShellPluginsTest` cases failed because a fresh worktree has no `cap sync`-generated
  `capacitor.plugins.json`. That is an environment precondition, not a viewer-related failure.
- **Production baseline:** `public/android/latest.json` records the 1.18.0 release APK as
  22,273,081 bytes (21.24 MiB) under the documented 50 MB Supabase Storage per-file limit.
- **Temporary dependency spike (reverted):** adding Media3 1.11.1, its Compose UI modules and
  `io.legere:pdfiumandroid:1.0.35` to the same debug build compiled and packaged successfully.
  The debug APK became 65,092,725 bytes: **+22,098,936 bytes (+21.07 MiB)** with all four ABIs.
  The change was reverted; no production dependency or manifest filter was merged.

## Dependency audit and pins

| Area                          | Pin / candidate                                                                                                                         | Licence and evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Decision                                                                                                                                                                                                                                                         |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Media3                        | **1.11.1** (`media3-exoplayer`, `media3-session`, `media3-ui-compose`, `media3-ui-compose-material3`)                                   | Apache-2.0; stable 2026-11-25. Artifact sizes: exoplayer 1.51 -> 1.62 MiB, session 0.87 -> 0.91 MiB, ui-compose 0.20 MiB, ui-compose-material3 0.37 MiB. The temporary build compiled against it.                                                                                                                                                                                                                                                                                      | Pin for Phase 2. Keep existing Quran/chat-audio service regression tests and measure R8 release delta; the compile spike is not behavioural approval.                                                                                                            |
| Coil                          | **3.4.0** (`io.coil-kt.coil3`, Compose artifact) — corrected during Phase 1 from the 3.7.0 desk pin                                     | Apache-2.0. The 3.7.0 and 3.6.x AARs declare `minCompileSdk=37`; 3.5.0 pulls Kotlin stdlib 2.4.0, which the repo's Kotlin 2.2.20 compiler cannot read. 3.4.0 is the newest release compatible with compileSdk 36 and Kotlin 2.2.20. There are no `coil` imports in `android/app/src` before the viewer; the 2.7.0 dependency was unused after the native ports retired.                                                                                                                | Replace the unused 2.7.0 dependency with 3.4.0 as Phase 1 did; do not keep two Coil majors. A future compileSdk 37/Kotlin 2.4 upgrade can revisit 3.7+.                                                                                                          |
| Native PDF engine             | **`io.legere:pdfiumandroid:1.0.35`** as the Phase 2 candidate                                                                           | Binding Apache-2.0; bundled PDFium is BSD-3-Clause; runtime Guava 33.5.0-android (Apache-2.0). Kotlin metadata `mv=2.2.0`, matching the repo's Kotlin 2.2.20. AAR 9.9 MB, 4 ABIs; native libraries are 18,159,028 bytes uncompressed. 64-bit ABIs have `PT_LOAD` alignment `0x4000` (16 KiB); 32-bit ABIs are `0x1000`. API exposes pages, rendering to bitmap/Surface, text pages, search/find, character boxes, table of contents/bookmarks, links, metadata and password exception. | Use 1.0.35 for the Phase 2 build if the device fidelity/security gate passes. Versions 2.0.2/2.0.3 need Kotlin 2.4.10 and 3.x is alpha; AndroidX `pdf-viewer 1.0.0-beta01` is beta and its alpha line requires compileSdk 37/AGP 9.2, so neither is adopted now. |
| Markdown / GFM / highlighting | Existing `react-markdown`, `remark-gfm`, `highlight.js` / `marked` in the repo, plus **KaTeX 0.19.1** and **Mermaid 12.0.0** candidates | KaTeX and Mermaid are MIT. KaTeX 0.19.1 is the current npm release (2026-10-23). Mermaid 13.0.0 appeared 2026-12-16, five days before this audit; 12.0.0 has been stable since 2026-09-10.                                                                                                                                                                                                                                                                                             | Reuse existing GFM/highlighting packages; pin KaTeX 0.19.1 and Mermaid 12.0.0 in Phase 3 after the advisory/dist-size check. Bundle only compiled distribution files, never the full npm packages or a CDN.                                                      |
| Office preview                | Existing `jszip` + `saxes` and the pure-JavaScript extraction rules in `backend/services/chat/document-text.ts`                         | Already in the repo; the server reader's zip/XML caps, entry caps and tests are the reference.                                                                                                                                                                                                                                                                                                                                                                                         | Copy/port the extraction logic into a browser-safe viewer module in Phase 3; no server upload and no Office SDK. The existing caps (2 MiB archive inflation, 1 MiB entry, 2,000 entries, 100,000 characters) remain the starting limits.                         |
| Light palette                 | Extend `scripts/generate-tokens.mjs` to emit a Compose light palette from `colorLight`                                                  | `colorLight` and `lightFillPairs` already exist and pass contrast checks for CSS; Kotlin currently receives dark only, and a token test asserts that.                                                                                                                                                                                                                                                                                                                                  | Phase 1 work: emit a light Compose colours/scheme, keep dark output byte-stable and update the token tests.                                                                                                                                                      |

### PDF candidate detail

`pdfiumandroid:1.0.35` is the latest stable 1.x artifact compatible with the repository's Kotlin
2.2.20; its AAR was published 2025-11-13 and the binding source wraps PDFium directly. It is the
only candidate that passes the desk gates today: compatible Kotlin metadata, Apache/BSD licences,
16 KiB-aligned 64-bit native libraries and the required text/search/outline APIs. Its known risks
are maintenance lag behind the Kotlin 2.4 line, the uncompressed native-library cost, the Guava
runtime dependency, and the fact that rendering fidelity has not yet been exercised on a device.
Phase 2 must prove password, search, selection, outline, night rendering and large PDF behaviour on
the fixture set before the native PDF path ships; otherwise the plan's PDF.js fallback or
open-another-app hand-off applies.

### APK weight measurement

The temporary dependency spike measured the cost on the debug APK with all four ABIs and no R8.
PDFium's native files alone are 18,159,028 bytes (17.32 MiB) uncompressed, because 16 KB-aligned
shared libraries are stored uncompressed in the APK.

- Removing `x86` and `x86_64` native libraries removes 9,578,284 bytes (9.13 MiB) from a
  phone-targeted APK; `arm64-v8a` + `armeabi-v7a` native libraries total 8,580,744 bytes
  (8.18 MiB).
- A debug-equivalent build with only those two ABIs would therefore add about 11.9 MiB before R8.
  The debug spike is an upper bound; the production release delta must be measured once the real
  viewer code and R8 rules exist.
- **Proposed release packaging:** restrict the release APK's native ABIs to `arm64-v8a` and
  `armeabi-v7a`; keep `x86_64` available in debug for emulator work. This avoids shipping 9.13 MiB
  of emulator-only libraries to phones. If x86 devices must be supported, the 35 MiB target does
  not fit and the owner must approve a higher measured ceiling (still under the 50 MB upload cap).
- The 35 MiB target is a constraint, not yet a measured result. The final number belongs after
  Phase 2's real dependency and R8 measurement.

## Format matrix findings

| Class         | Phase 0 finding                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Images        | Coil 3.4.0 + platform decoder is the path (the compileSdk-36/Kotlin-2.2-compatible pin). HEIC/HEIF still needs device validation, especially API 26-27; no bundled HEIF decoder is selected. TIFF has no vetted Android decoder candidate in this audit; keep the explicit unsupported/hand-off state until a pure-Java or 16 KB-compliant decoder passes. SVG stays in the sandboxed document host. |
| Audio / video | Media3 1.11.1 + Compose UI is compile-compatible. Container/codec coverage (MKV, MOV, 3GP, OPUS, AMR, AVI) and PiP/background behaviour still need the fixture matrix on device. AVI and exotics hand off; no second software video stack in balanced premium.                                                                                                                                       |
| PDF           | Candidate selected above, subject to the device gate. PDF.js remains the React viewer's engine and is not installed in the OS viewer by default.                                                                                                                                                                                                                                                     |
| HTML / SVG    | Hardened document host Safe mode; per-file Open as web page with optional remember; no app bridge/cookies. Device WebView isolation test pending.                                                                                                                                                                                                                                                    |
| Markdown      | Full offline reader in the document host with the pinned assets above; unsupported syntax degrades to code.                                                                                                                                                                                                                                                                                          |
| Office        | Local preview + "معاينة" + Open in another app; reuse the existing JSZip/saxes extraction logic. No server and no full Office engine.                                                                                                                                                                                                                                                                |
| APK           | Native PackageManager inspection with Install as the primary action; system installer only. Device tests pending.                                                                                                                                                                                                                                                                                    |
| Unknown       | Native fallback with metadata and share/save/open-elsewhere.                                                                                                                                                                                                                                                                                                                                         |

## Platform decisions still needing the device or owner

- **WebView on API 26-27:** `WebView.setDataDirectorySuffix` is API 28+. The design keeps the
  separate `:fileviewer` process on API 28+ and can run the same hardened document WebView in the
  main process on API 26-27 with no bridge, unique origin, scripts/network off by default and no app
  cookie access. That is weaker isolation than a separate data directory. The owner must accept
  this reduced mode or raise the document-renderer floor to API 28 with hand-off on older phones.
- **Universal Open-with alias:** the intended mechanism is an `activity-alias` with `*/*`
  filters, disabled by default and toggled with `PackageManager.setComponentEnabledSetting` from
  the viewer preference. Desktop audit confirms the API shape; the chooser refresh and OEM
  behaviour need a device test before Phase 1 ships the setting.
- **16 KB device check:** the PDFium ELF headers pass 16 KiB `PT_LOAD` alignment, and the CI
  emulator matrix now exercises the debug APK on API 35 and 36 `google_apis_ps16k` (16 KB page)
  images; see [device-tests.md](device-tests.md). Existing native entries in the app are small
  AndroidX helper libraries; adding PDFium is the first substantial native payload, so physical
  16 KB hardware and the signed release artifact remain owner gates.
- **Device measurement suite (not runnable here):** RMX3195 cold/warm viewer frame, image/audio/
  video start, native PDF first page, inline WebView document start, memory on the large fixtures,
  jank, PiP/picture-in-picture and background-audio lifecycle, `.env` save failure paths, APK
  install/cancel/refusal, and the alias toggle. The emulator CI now covers functional versions of
  several flows on API 26/28/35/36 and 16 KB images ([device-tests.md](device-tests.md)); the
  RMX3195 timing, memory and jank measurements remain physical-phone gates.

## Exit checklist

- [x] ADR-0297 and the work order accepted; statuses updated from proposed.
- [x] Dependency licences, current stable versions, Kotlin metadata and 16 KB alignment status
      recorded from published artifacts.
- [x] PDF engine candidate recommended (`io.legere:pdfiumandroid:1.0.35`) with explicit fallback.
- [x] Office preview, Markdown assets, Media3/Coil pins and ABI packaging recommendation recorded.
- [ ] Owner accepts this report (including the API 26-27 WebView mode and two-ABI release
      packaging).
- [ ] Device gates on the RMX3195 / physical 16 KB hardware: PDFium fidelity and performance,
      WebView isolation, alias toggle, media/PiP/background, install flow and final memory/start
      numbers (functional API 26/28/35/36 and 16 KB emulator coverage runs in CI; see
      [device-tests.md](device-tests.md)).
- [x] No viewer intent filter or production code change merged in Phase 0.

Phase 1 should not start until the owner accepts the desk findings and either runs or explicitly
waives the device gates above. The next implementable step after that is the Phase 1 native host
and image/text/`.env` slice, with the universal alias disabled and no PDF/media/Office claims yet.
