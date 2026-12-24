# The device file viewer: Phase 6 report

**Status:** Phase 6 convergence bridge and shared capability fixture landed
2026-12-21. The owner enabled the shared door switch (`nativeDoors: true`) on
2026-12-22 for the signed device pass; the React viewer remains the website,
browser and fallback renderer. Device verification of every door, privacy
cleanup and traffic gates remain open below. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md).
Work order: [file-viewer.md](file-viewer.md).

## What shipped

- **Shared capability and fixture table.** Added
  `shared/fixtures/file-viewer/capabilities.json`, read by both the web and
  Android suites. It holds 23 classifier cases with `webKind`/`nativeKind` and
  optional magic `headerHex`, seven web-door capability rows with their allowed
  native kinds, the bridge size limits (`urlBytes` 256 MiB,
  `dataUrlChars` 16 MiB, `dataBytes` 8 MiB, `textBytes` 2 MiB), and the
  `nativeDoors` parity switch (enabled 2026-12-22 after owner approval). Cases cover raster images
  (including the web-unsupported TIFF/HEIC and a text-poisoned `.png` that fails
  closed to native `UNKNOWN`), PDF, DOCX/XLSX/PPTX/ODS, Markdown/HTML/SVG, code
  and CSV, `.env`, MP3/MP4, APK and unknown binary bytes. The web fixture test
  pins `fileViewerKind`; the Kotlin fixture test pins `ViewerFormat.classify`
  with the same header bytes and the bridge limits.
- **Frontend native-viewer helper.** Added
  `frontend/shared/file-viewer/native-viewer.ts`: it reads the shared table,
  refuses to switch while `nativeDoors` is closed, checks the Capacitor plugin,
  maps only supported web kinds, resolves relative media URLs to absolute
  `http(s)`, refuses credentials and non-web schemes, enforces URL/data limits,
  and calls the `FileViewer` plugin once with `{ fileName, mimeType, byteSize,
source }`. A bounded cached `blob:` file is read into a data URL within the
  bridge data limits; larger blobs, errors, plugin absence and staged-composer
  blob sources return `false`, leaving the React viewer fallback in place. A tiny
  `native-viewer-door.ts` check keeps browsers synchronous without importing the
  capability table and lazy-loads the helper only in the shell, so route
  first-load budgets are unchanged.
- **Door wiring (gated).** `viewer-launcher.tsx` (Community post images and
  code/text doors), `generated-file-viewer.tsx` (generated CSV/QR exports),
  `chat-thread-view.tsx` and `assistant-panel.tsx` now route a tap through the
  lazy door check when the shared parity gate is open, and otherwise keep
  today's synchronous React door. The React viewer code was not deleted or
  altered for browsers. With the gate closed the existing door tests behave
  exactly as before; opening the one fixture flag is the reversible switch
  after the owner's measured parity pass. On 2026-12-23 chat and generated PDFs
  with the server page-picture fallback deliberately stay on the React PDF.js
  reader inside the shell, so a malformed embedded font uses the same
  page-picture ladder as the site; native PDFium remains the PDF path for
  local/OS-opened files without that fallback.
- **Capacitor bridge.** Added the `FileViewer` Capacitor plugin
  (`FileViewerPlugin.kt`) and registered it in `MainActivity` alongside the
  existing app plugins. It accepts only the first-party site or Capacitor
  localhost document origin, validates the source type/value and starts the
  native `FileViewerActivity` through a FileProvider read grant. The three
  source types are:
  - `url`: an `http(s)` signed/generated file URL downloaded with the existing
    Phase 5 redirect/credential/size rules (max 256 MiB, no app cookies or
    session headers, no logs of URL/file name);
  - `data`: a generated base64 or percent-encoded data URL (bounded to 16 MiB
    of URL characters and 8 MiB decoded bytes);
  - `text`: a short UTF-8 export (bounded to 2 MiB).
- **Transient, non-persistent bytes.** `ViewerBridge` writes into a fresh
  app-private `cacheDir/viewer-bridge/<token>/` session, sanitizes the leaf file
  name/extensions, and never stores source URLs or credentials. The
  `viewer_bridge` FileProvider path exposes the single staged file for the
  viewer's read grant; `FileViewerActivity.onDestroy` clears the bridge cache,
  failed plugin opens clean only their own session, and sessions older than
  24 hours expire on the next open. No source bytes are written to product
  storage, backup, recents or the offline shelf; the web door's React viewer
  remains the fallback when any bridge step fails.
- **No new permissions or product routes.** Manifest permissions, product
  `screens.json`/`parity-plan.json`/`parity.json` rows, the existing React
  viewer and all prior native behavior are unchanged. The bridge only adds the
  FileProvider cache path and the plugin registration.

## Verification

- Android targeted tests: **9 new tests, 0 failures** (`ViewerBridgeTest` 6:
  trusted origins, data URL/base64/percent/unicode decoding and bounds, file
  name sanitization, text/data materialization, hostile-source refusal, expiry
  and cleanup; `ViewerCapabilitiesFixtureTest` 3: manifest shape, limits match
  constants, all 23 cases match `ViewerFormat.classify`).
- Web targeted tests: the new capability fixture and native-helper suites pass
  (`shared/fixtures/__tests__/file-viewer-capabilities.test.ts` 3,
  `frontend/shared/file-viewer/__tests__/native-viewer.test.ts` 5), the
  existing generated/viewer-item suites pass (18 tests across those four
  files), and the touched door suites (`chat-thread-view`,
  `assistant-panel`, `assistant-launcher`, `post-image-gallery`) pass 82 tests.
- `npm run document:build` succeeds; `:app:assembleDebug` succeeds at
  **65,893,079 bytes** (36 bytes above the Phase 5 debug build; unminified
  debug with all ABIs is not release-size evidence). The APK contains the
  `FileViewerPlugin` class and the `viewer_bridge` FileProvider path; the
  merged manifest keeps the same 24 permission entries. No local release/R8
  run was made under the VPS heap limits.
- `npm run build` and `npm run perf:check` pass with the lazy door check. In the
  CI build the shared door helper added about 0.3 KB gzip to the warmed
  assistant-panel chunk and 16 routes crossed their committed runtime-weight
  ceilings by less than a KB; `perf/runtime-weight.json` moves those 16
  ceilings by 1 KB from that CI build measurement, matching the earlier
  shared-chunk raises. `npm run typecheck`, `lint:fix`, `format`/`format:check`,
  `check:branch-base`, `check:copy`, `check:parity`, `check:arabic`,
  `check:digits`, `check:tokens`, `check:surfaces` and
  `check:native-manifest` pass.

## Device-pass follow-ups (2026-12-22)

On the reference Realme C25 (RMX3195, Android 13) with 1.20.0/1.20.1, the
owner verified native doors for cached chat images, PDFs and voice notes plus
remote HTML web-page mode, and reported the remaining fixes landed here:

- PDF pinch keeps the last page visible and debounces width renders; the
  toolbar uses compact icon buttons so **خيارات** stays on one line; the fit
  menu names the action (`ملاءمة العرض` / `ملاءمة الصفحة`), not the current
  mode; full-screen also applies the immersive legacy flags for 3-button
  navigation bars.
- `.env` Save As writes directly to Downloads with the exact name via
  MediaStore on Android 10+; edits to a remote `.env` copy save there instead
  of rewriting the transient cache, and the replaced viewer entry becomes the
  saved local copy.
- Chat voice-note playback on Android falls back to the cached `blob:` in the
  page element when the media3 service reports an error or does not start
  within four seconds, while keeping the native background service when it
  works.

### Owner device pass — 1.20.3

Reference device: Realme C25 (**RMX3195**, Android 13), release **1.20.3**
(versionCode **22003**), APK SHA-256
`8bc327ac12b2f20639ab8900227d4edfb754b1a1d0f9f6b416452b4b8fa8b4fd`.

- **Audio (Quran and chat):** Quran played with the pause state shown, pause/resume worked, playback survived closing the app and the notification pause/play controls worked; Stop from the notification cleared the bar. The Quran mini-player appeared across pages, paused when a voice note started and returned paused afterward. Voice-note bubbles played/paused, the floating bar appeared on other pages, notification controls worked and playback survived closing the app. After reopening the app the active Quran clip stayed at its Ayah and the floating bar still controlled it. The native controller connection fix came from media3's legacy `super.onConnect` empty-command result; see ADR-0086's 2026-12-22 amendment.
- **Remote `.env` save:** an edited remote `.env.example` saved in **التنزيلات** as `.env.example` (no `.txt`) via MediaStore on Android 10+.
- **Doors and viewer:** cached chat image, PDF and voice-note doors opened in the native viewer and Back returned to the chat; remote HTML opened in safe mode and **فتح كصفحة ويب** switched to web-page mode. Remote Markdown was verified on 2026-12-23 with the site's own `https://royaraqamia.com/brand/mcp/README.md` (the device network still blocks GitHub/jsDelivr): the native document viewer rendered its heading, paragraphs, bullets, link and inline code, with **المصدر** and **المعروض** both available; local Markdown was verified earlier.
- **Open visual item:** the PDF full-screen app bars hide, but the Realme 3-button navigation bar still stays visible after both the compat controller and legacy immersive flags. This looks like a ColorOS navigation-bar policy (the system "hide navigation bar / auto-hide buttons" setting is unavailable because AppBlock blocks Settings); it remains a visual open item, not an audio blocker.
- **Deferred physical gates unchanged:** physical 16 KB hardware, TalkBack/200% (Settings blocked), and formal RMX3195 timing/jank measurements.

### Owner device pass — 1.20.4

Reference device: Realme C25 (**RMX3195**, Android 13), release **1.20.4**
(versionCode **22004**), APK SHA-256
`2b41ed9add9e6845c140996c6c33af284f68ed9d99993d1c64d5df3868a9a8ed`.

- **Chat send:** a PDF plus a screenshot staged as exactly one tile each, sent once with no duplicate chips or error toast. The earlier failure was production `save_chat_draft` returning `42702: column reference "body" is ambiguous`; migration `20270341000000` fixed it, and failed draft saves now roll back the optimistic attachment row.
- **Video send and viewer:** the 0:31 video left «جاري الإرسال»، arrived once in the thread and Chats list, and played in the native video viewer with controls; Back returned to the chat with the message intact. The large row that previously failed with `native local store readAll refused` now saves and loads through the direct large-value SQLite read; Chat media metadata is split from blobs so budget sweeps never read video rows.
- **Voice-note saves:** three notes saved with dated `voice-note-…wav` names, a «تم حفظ الملف في التنزيلات» toast, and orange audio icons in **التنزيلات** instead of the earlier malformed duplicate names.
- **Remaining viewer doors:** remote Office `sample1.docx` opened in the isolated native preview, and remote `manifest.json` opened in the native text/code viewer; Back returned to the chat from both. Together with the 1.20.3 pass, every supported native door class — images, audio, video, PDF, Office preview, code/`.env`, JSON/text, remote HTML and Markdown — has been checked on the reference device.
- **Open visual item and deferred gates:** the ColorOS full-screen navigation-bar item and the physical 16 KB, TalkBack/200% and formal timing/jank gates remain as recorded above.

## Convergence follow-up — 2026-12-24

The owner's 2026-12-24 review found four attachment gaps after the device passes:
a chat PDF drew overlapping Arabic text on one renderer and an Android PDF page
ended on «تعذّر عرض هذه الصفحة»; files felt heavy and flashed loading states;
composer picks and restored/pending/draft bubbles did not reach the native
viewer; and the floating audio waveform drew low peaks as dots. The follow-up
follows [ADR-0304](../adr/0304-attachment-viewer-performance-and-native-fallback.md):

- **All kinds, all surfaces.** The capability table now enables the `file` door
  too; composer local and restored draft tiles, pending/draft bubbles, member,
  assistant and specialist threads, generated files and Community media share
  the native door on Android and keep the React reader in browsers. Restored
  draft uploads open through the existing membership-checked signed-path route.
- **Chunked, immediate bridge.** `FileViewerPlugin` now streams local
  `File`/Blob picks in bounded 512 KiB base64 chunks with `begin`/`append`/
  `finish` into a transient app-private session, opens `FileViewerActivity` on
  the pending token with its native loading screen, and completes URL opens in
  the background. The old 8 MiB single data-URL ceiling no longer limits
  composer files; sessions still clean up on close/expiry/trim. No new
  persistent copy of private bytes was added.
- **PDF on Android.** Chat and generated PDFs no longer stay on the React
  reader inside the shell. PDFium remains primary; when PDFium cannot open or
  render a page, the viewer opens the isolated `:fileviewer` document host with
  bundled offline PDF.js path-glyph rendering (standard fonts included), with
  prefixed polyfills for the WebView 111 floor.
- **PDF on the website.** `ViewerPdf` starts on client-drawn vector pages with
  `disableFontFace` and same-origin standard fonts; server page pictures remain
  the per-page automatic fallback and explicit toolbar toggle. Documents over
  8 MiB fetch by range without eager auto-fetch. Re-opened images initialise as
  painted from a bounded in-memory URL set instead of flashing a spinner.
- **Waveform.** `AudioScrubber` uses equal-width grid columns that fill the
  card, normalises unnormalised stored shapes and floors bars at a readable
  height, removing the 2 px dot row seen in the floating player.

Verification for this follow-up is recorded with the pull request and in the
test suites beside these files; owner device verification remains the final
phone pass.

## Open gates

- **Door parity device verification is complete for the supported classes.** `nativeDoors` stays
  enabled in `shared/fixtures/file-viewer/capabilities.json` by owner decision
  (2026-12-22), and the owner exercised images, audio, video, PDF, Office preview,
  code/`.env`, JSON/text and remote HTML/Markdown on the reference RMX3195 through
  1.20.4, with Back returning from each. A future regression still restores
  `nativeDoors: false` for that release while keeping the React fallback path
  intact. No browser behavior changes. CI covers API 26/28/35/36 and 16 KB
  emulator checks through [device-tests.md](device-tests.md), including a
  debug-only bridge harness.
- **Physical shell bridge pass still open.** CI's debug-only
  `BridgeHarnessActivity` loads `bridge-harness.html` through the localhost
  Capacitor server, proves `FileViewerPlugin` injection opens the native viewer and
  that the transient `viewer-bridge` cache is removed on close
  ([device-tests.md](device-tests.md)). The real shell WebView session, signed
  cookie URLs, network/session-URL failure fallback, returning to the web door
  and transient cleanup across process death/trim remain for the owner's phone
  pass. A signed chat attachment URL that needs cookies rather than its signed
  query fails closed to the React viewer.
- **Scope of the bridge:** one item per open request, no multi-item native
  gallery; staged composer files use `blob:` URLs and remain on the React
  viewer; cached bridge bytes are app-private temp files (not a stream provider)
  and are cleaned at close/expiry, not guaranteed retained across process death.
  Direct remote streaming and the Phase 1-5 device/security/print/accessibility/
  baseline-profile/release-size gates remain open as recorded in the earlier
  reports.
