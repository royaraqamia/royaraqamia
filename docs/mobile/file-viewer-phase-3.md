# The device file viewer: Phase 3 report

**Status:** Phase 3 isolated document-host implementation landed 2026-12-21.
The owner waived the Phase 0 desk-only device gates for the earlier native
phases; WebView isolation, renderer fidelity and device/security measurements
remain open and are recorded below. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md).
Work order: [file-viewer.md](file-viewer.md).

## What shipped

- **Separate host process and activity.** Added the Android library module
  `:fileviewer` with `DocumentViewerActivity`, merged into the APK as
  `exported="false"` with `android:process=":fileviewer"`. It has its own
  Compose chrome, Arabic/English resources, dark/light colours passed from the
  viewer tokens, insets and back navigation. It does not depend on Capacitor,
  the app shell, the app session or the app's WebView data.
- **WebView isolation.** On API 28+ the host calls
  `WebView.setDataDirectorySuffix("fileviewer")` in its own process before the
  first WebView. JavaScript, file access, content access, universal file
  access, DOM storage, database storage, multiple windows, geolocation and
  mixed content are off; no JavaScript interface is installed. Cookies are
  refused; there is no app cookie, bridge or `AppGraph`. Safe HTML/SVG has
  scripts and network disabled; Web-page mode is an explicit per-file opt-in
  warning with optional no-backup remembering.
- **Session-token streamer.** `DocumentStreamer` serves a single random
  session-token path on a virtual HTTPS origin, checks scheme/host/token and
  safe relative paths, serves only the generated renderer assets or the one
  validated `content://` document, supports bounded single-range requests
  (206/416 headers), caps documents at 16 MiB, rejects traversal, foreign
  tokens, non-GET requests and all non-viewer requests in safe mode, and sets
  strict CSP, `nosniff`, no-store and same-origin headers.
- **HTML/SVG entry and Web mode.** Phase 2's `DOCUMENT` fallback now launches
  the isolated host. HTML and SVG open in Safe mode with a persistent native
  banner; "Open as web page" requires confirmation, optionally remembers the
  choice for that hashed file under `noBackupFilesDir`, and enables network and
  scripts only for that document. External links open only after an explicit
  native confirmation, and forms are blocked.
- **Offline Markdown reader.** The Vite-built renderer in `viewer-document/`
  renders GFM with `remark-gfm`, syntax highlighting with `rehype-highlight`,
  math with `remark-math` + KaTeX 0.19.1, Mermaid 12.4.1 diagrams (lazy
  chunks), a local frontmatter card, heading outline, rendered/source toggle
  and in-document search with match count and previous/next selection.
  Raw HTML is not rendered; remote images are blocked; safe relative images
  map through the streamer's raw sibling route.
- **Local Office preview.** DOCX, XLSX, PPTX and ODS archives are parsed
  locally by JSZip + saxes with the Phase 0 ceilings: at most 2,000 entries,
  1 MiB per entry, 2 MiB inflated total, 100,000 characters, 5 sheets and 20
  slides. The Compose banner and renderer header say "معاينة" / Preview and
  expose Open in another app; no bytes leave the device and no Office SDK is
  bundled.
- **Curated entry and assets.** Added HTML/SVG/Markdown/Office MIME filters to
  the viewer's VIEW/SEND/SEND_MULTIPLE filters. `npm run document:build` runs a
  dedicated Vite build into generated `:fileviewer` assets (wired into
  `android:sync`); the generator ignores the output and does not pull in the
  Next/Capacitor provider stack. Added KaTeX/remark-math/rehype-katex/Mermaid
  dependencies. KaTeX stays pinned to 0.19.1; Mermaid moved from the Phase 0
  12.0.0 candidate to 12.4.1 after the production audit found advisories in
  12.0.0's lodash-es/chevrotain chain, with package overrides pinning
  `katex` to 0.19.1 and `lodash-es` to 4.18.1 (`npm run audit:deps` passes).

## Verification

- `npm run typecheck`, `npm run document:build` (Vite, offline renderer bundle
  with 139 files / ~7.2 MB raw assets), `npm run audit:deps -- --scope=production`,
  `npm run check:parity`,
  `check:copy`, `check:tokens`, `check:digits` and `check:arabic-order` pass.
- Renderer unit tests: 7 tests pass (`viewer-document/__tests__`), covering
  frontmatter, relative-asset safety, label parity, DOCX/XLSX extraction and
  the zip-expansion ceiling.
- Library JVM/Robolectric tests: 6 tests pass, covering range parsing,
  traversal/token rejection, WebView floor parsing, intent/colour/name/kind
  validation, per-file Web mode URLs and no-backup choice storage.
- Touched Android JVM tests: **73 tests, 0 failures** (41 viewer, 14 theme,
  12 existing media-store, 6 document-host). `:app:assembleDebug` packages the
  generated document assets at **65,732,345 bytes**; `:app:assembleRelease`
  passes R8 at **29,241,290 bytes (27.89 MiB)** with the renderer assets
  inside, under the 35 MiB target and 50 MB upload ceiling. The merged manifest
  carries the unexported `:fileviewer` activity and no new permissions.

## Open device and security gates

- The emulator CI exercises HTML in Safe mode, the Open as web page dialog,
  DOCX Office preview and the absent error state in the isolated `:fileviewer`
  host on API 26/28/35/36 and 16 KB images ([device-tests.md](device-tests.md)).
  WebView process isolation under hostile input, CSP enforcement, Range
  streaming, external-link dialog, Web-page mode, KaTeX/Mermaid rendering,
  WebView floor state, the API 26-27 reduced-isolation decision, OEM WebView
  differences and hostile/offline fixtures remain physical-phone or owner gates
  before the document path is advertised as device-verified.
- Folder-tree browsing UI and persisted tree grants are not implemented in
  this slice; the streamer already accepts safe sibling paths only when the
  document URI carries a tree grant. Relative assets without a tree grant show
  their placeholder/error state.
- The generated renderer output is ignored and built by `npm run document:build`
  (part of `android:sync`); a bare Gradle checkout without that asset build has
  no document renderer until it runs. CI and the release script run the sync.
- Phase 4 (APK inspection and system-installer flow), Phase 5 delivery polish
  and Phase 6 in-app convergence remain open.
