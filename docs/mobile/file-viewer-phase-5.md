# The device file viewer: Phase 5 report

**Status:** Phase 5 entry points and delivery polish landed 2026-12-21.
Entry points, settings, folder browsing, explicit remote links, the offline
shelf, print adapters, adaptive actions, keyboard shortcuts and drag-and-drop
are implemented and covered by VPS checks. Device, network, print, accessibility
and release-size gates remain open and are recorded below. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md).
Work order: [file-viewer.md](file-viewer.md).

## What shipped

- **Complete entry points.** Added static launcher shortcuts and internal
  actions for **Open folder** and **Open link** alongside the existing Open file
  and Settings shortcuts. `ViewerIntents` validates the new actions before the
  activity opens a picker/dialog. Nothing existing was removed or disabled; the
  React viewer, product routes and universal-alias filters are untouched.
- **Folder browser.** `ViewerFolders` reads direct children of a user-picked
  SAF tree via `DocumentsContract.buildChildDocumentsUriUsingTree`, never
  outside the grant and without a recursive scan. It shows directories (first)
  and files the classifier recognises, caps at 500 entries with a truncation
  notice, and sorts names deterministically. The picked tree is the single
  persisted URI grant under viewer-private storage; replacing it releases the
  previous grant and Settings can remove it. Opening a file uses a tree-derived
  document URI so the isolated document host can resolve granted sibling assets,
  and Back from a folder-opened file returns to that folder listing.
- **Explicit remote links.** The settings dialog and Open link shortcut accept
  only `http`/`https` URLs, refuse embedded credentials, show the lower-cased
  host and cleaned display name, and never log or persist the source URL.
  Redirects are followed manually up to three hops, refusing non-HTTP targets,
  credentials, and HTTPS-to-HTTP downgrades. Downloads are bounded at 256 MiB
  into app-private `cacheDir/viewer-remote/`, checked for content type/name and
  opened through the normal content pipeline with a visible source-host marker.
  Opening and saving both come from explicit user actions; temp copies expire
  after 24 hours and are removed on close, a new load or cache clear. A
  low-memory trim does not delete a remote file still open in the preview or
  isolated document host.
- **Offline download shelf.** `ViewerOfflineShelf` stores explicit copies under
  `filesDir/viewer-downloads/files/` with a 512 MiB / 50-entry quota, index
  metadata limited to cleaned display name, host, MIME, size, kind and time
  (never the URL), and a FileProvider path for opening. The opened state comes
  from the Open link dialog or the **Save offline** action on a remote temp
  file. Settings lists entries with host/size, opens or deletes one, shows the
  quota summary, and clears the shelf; failures report quota/limit/IO states.
- **Settings.** Added Open folder, Open link, Open by default
  (`ACTION_APP_OPEN_BY_DEFAULT_SETTINGS` on API 31+ with application-details
  fallback), folder-grant status/clear, remembered HTML choice count and clear
  (`DocumentChoices.count`/`clearAll` in the isolated library), offline shelf
  list/quota/open/delete/clear, temporary cache size/clear
  (`ViewerCache` covers only viewer temp directories) and the existing language,
  theme, universal alias and recents controls. The settings column is centered
  up to 720 dp on large screens.
- **Print/share/save polish.** Native print adapters write a PDF into the
  system print manager for images (bounded decode up to 3000 px/12 MP) and PDFs
  (`PdfRenderer` page rendering bounded to 1400 x 2000 with a 128 MiB copy
  fallback). The isolated document host exposes Android WebView print for
  HTML/SVG/Markdown/Office. Share, Save a copy and Open in another app remain
  on every loaded file; print appears for images/PDFs and remote files offer
  Save offline.
- **Adaptive and input work.** At width >= 600 dp the viewer's action controls
  move to a 300 dp side panel beside the content instead of a stretched bottom
  bar; the folder browser, settings, message and document screens keep
  edge-to-edge insets and adaptive width. Hardware keys control media
  (Space play/pause, Left/Right seek +/-10 s) and PDF (`=`/`-` zoom,
  PageUp/PageDown/arrows page navigation). Content URIs can be dropped onto the
  viewer window and go through the same validation/cap path. Compose text
  scaling and system animator duration scale are respected by the existing
  components; TalkBack labels are text/contentDescription based.
- **No new permissions.** The manifest keeps the existing permission set; no
  storage, all-files, media or package-query permission was added. APKs remain
  excluded from recents and the sensitive-file rules remain unchanged.

## Verification

- `:app:compileDebugKotlin` and `:fileviewer:compileDebugKotlin` pass;
  `:app:assembleDebug` succeeds with generated document assets: debug APK
  **65,893,043 bytes** (unminified debug with all four ABIs is not release-size
  evidence, and the release/R8 build was not run on the VPS). The APK contains
  the four viewer shortcuts (file, folder, link, settings); the merged manifest
  keeps the same permission set and receiver/provider declarations.
- Touched Android JVM/Robolectric tests: **37 tests, 0 failures** —
  `ViewerRemoteTest` (6: URL/credential/redirect rules, extensions/MIME,
  bounded copy, temp expiry), `ViewerOfflineShelfTest` (5: shelf save/no URL,
  quota, delete/clear, entry limit/corrupt index, cache accounting),
  `ViewerFoldersRobolectricTest` (3: tree IDs/document URIs, stable listing
  filter/sort, cap/permission/IO states), `ViewerStoreTest` (9: existing cases
  plus folder-grant persistence/rejection), `ViewerIntentsTest` (8: existing
  cases plus folder/link actions) and
  `:fileviewer:DocumentSecurityTest` (6: existing cases plus remembered-choice
  count/clear).
- `npm run document:build` succeeds (offline renderer assets, 139 files).
  `npm run typecheck`, `lint:fix`, `format`/`format:check`,
  `check:branch-base`, `check:copy`, `check:parity`, `check:arabic`,
  `check:digits`, `check:tokens`, `check:surfaces` and `check:native-manifest`
  pass. No TypeScript production code changed.

## Open device and delivery gates

- **Emulator coverage and remaining phone pass.** CI exercises the Settings
  screen, Open-link dialog, a loopback HTTP download feeding the offline shelf
  save/open/delete round-trip, and the launcher entry on API 26/28/35/36 and
  16 KB images ([device-tests.md](device-tests.md)). Real caller entry points
  (chooser, Files, Share/Share multiple, SAF folder providers, launcher
  shortcuts, drag-and-drop), universal Open-with on/off, all local formats in
  airplane mode, real-network remote links, cancel/permission paths and
  remove/disable regression checks remain for the owner's phone pass.
- **Remote streaming is download-then-open, not direct range streaming.**
  Remote files open after a bounded local download (256 MiB cap); direct Media3/
  PDFium/WebView range streaming for larger files or server-dependent readers is
  not added. Larger links fail with the visible too-large state and remain an
  open follow-up if direct streaming is required.
- **Print fidelity and support are device-gated.** Native image/PDF print
  adapters and WebView print compile and are bounded, and CI confirms the PDF
  Print action is exposed, but no print service job has been observed on a
  device; A4 scaling, landscape pages, password PDFs, multi-page ranges and
  printer spoolers still need the device pass.
- **Input and accessibility:** keyboard handling, drag-and-drop and the >=600 dp
  layout are implemented but not exercised with a hardware keyboard, mouse,
  stylus, trackpad, foldable or 200% font/TalkBack run. Hover tooltips, stylus/
  trackpad gesture polish and a device-verified reduced-motion pass remain open.
  Folder listing hides files the extension/MIME table cannot classify and has no
  thumbnail/grid view yet.
- **Baseline profile/release size:** the baseline profile generator still
  covers the shell launch only; generating and verifying a viewer startup
  profile and the signed release APK size/profile need an emulator/owner release
  run (the local VPS does not run R8 with the 4 GB project heap).
- **Inherited gates:** all Phase 1-4 device, WebView-isolation, installer,
  media/PiP/notification, PDF-fidelity and Play-distribution gates remain open
  as recorded in the earlier reports.
