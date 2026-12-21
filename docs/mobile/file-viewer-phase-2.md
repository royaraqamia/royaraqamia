# The device file viewer: Phase 2 report

**Status:** Phase 2 native media and PDF implementation landed 2026-12-21. The
owner waived the Phase 0 desk-only device gates for Phase 1; the Phase 2
device, codec, PiP, notification and PDF-fidelity gates remain open and are
recorded below. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md).
Work order: [file-viewer.md](file-viewer.md).

## What shipped

- **Native media host.** Current `ViewerKind.AUDIO` and `ViewerKind.VIDEO` files route to
  a Compose media surface instead of the Phase 1 fallback. Audio and video play
  through `ViewerMediaService`, a viewer-owned `MediaSessionService` with its own
  session id `viewer-media-playback`, channel `viewer_media_playback` and
  notification id `7611`. The Quran and chat-audio services keep their ids,
  channels and callbacks unchanged.
- **Media controls.** The surface uses Media3 1.11.1 and
  `PlayerSurface` with the viewer's own Material 3 controls: seek slider,
  play/pause, ±10 s skips, mute, 0.75/1/1.25/1.5/2× speed, sleep timer
  (5/15/30/60 min), audio and subtitle track pickers, external subtitle file
  picker with MIME detection (VTT/SRT/ASS/SSA), fit/crop toggle, screen lock,
  subtitle cue overlay, and local swipe gestures for seek, brightness (left)
  and player volume (right). Double-tap seeks ±10 s; tap toggles controls.
- **Background audio and PiP.** Playback runs through the media session so it
  survives the screen turning off or the task being removed while playing, with
  the system notification controls. Video enables Android 12+ auto-enter PiP
  and enters PiP from `onUserLeaveHint` on API 26–30; the viewer chrome and media
  controls hide while in PiP. Idle services stop on task removal.
- **Resume.** Audio and video positions are saved at most every two seconds and
  on page exit to `noBackupFilesDir/viewer/resume.json`, keyed by the same
  SHA-256 URI identity as recents, capped at 100 rows, and cleared by the
  viewer's Clear recent files action. No raw content URIs are stored.
- **Native PDF.** Added `io.legere:pdfiumandroid:1.0.35` and a serialized IO
  session around PDFium: continuous scroll and single-page layouts, fit-width
  and fit-page modes, zoom 0.5–3×, 90° rotation, night inversion, outline
  bookmarks, full-document text search, page jump, thumbnail grid, page-text
  selection/copy, and password-prompt/retry states. Rendering is bounded to
  1,800 × 2,600 px pages and malformed/permission failures keep the viewer open
  with retry and hand-off actions.
- **Classifier and entry points.** `ViewerFormat` now keeps binary audio, video
  and PDF files in their own classes while still refusing to send an arbitrary
  binary header to the text renderer. Curated manifest filters add the Phase 2
  PDF and media MIME types to `ACTION_VIEW`, `ACTION_SEND` and
  `ACTION_SEND_MULTIPLE`; the universal alias remains opt-in and disabled.
- **Release packaging.** Release builds filter native ABIs to `arm64-v8a` and
  `armeabi-v7a` so PDFium's emulator-only `x86`/`x86_64` libraries are not
  shipped to phones; debug keeps all ABIs for the emulator.

## Verification

- `:app:compileDebugKotlin`, `:app:compileDebugJavaWithJavac` and
  `:app:assembleDebug` pass on JDK 21 / SDK 36 / Gradle 8.14.3 against Media3
  1.11.1 and PDFium 1.0.35. Debug APK: **62,919,264 bytes** (Phase 1 debug
  46,593,408 bytes; delta +16,325,856 bytes / +15.57 MiB with all four ABIs and
  no R8, matching the Phase 0 PDFium estimate).
- `:app:assembleRelease` also passes with R8 and the two-ARM-ABI filter.
  Unsigned release APK: **26,545,238 bytes** (25.32 MiB) against the
  22,273,081-byte 1.18.0 production baseline and the 35 MiB target / 50 MB upload
  ceiling; the APK contains PDFium only for `arm64-v8a` and `armeabi-v7a`.
- Viewer JVM suite: **41 tests, 0 failures**: format classes and binary
  handling, intent validation, hashed recents/settings/resume bounds,
  `.env` masking/save paths, media clock/speed/percentage/subtitle MIME helpers,
  PDF rotation/aspect/fit-page geometry, and the universal-alias toggle.
- Existing media store tests touched by the Media3 upgrade:
  `ChatAudioQueueTest` (5) and `QuranAudioStoreTest` (7) pass.
- `ThemeTest` (14) still passes from the Phase 1 viewer theme suite.
- Combined JVM run touched by this phase: **67 tests, 0 failures**.
- Manifest inspection confirms the viewer activity with PiP enabled, curated
  PDF/audio/video filters, the viewer media service, and no new permissions.
- `check:screens`, `check:tokens`, `check:copy`, `check:parity`,
  `check:digits` and `check:arabic-order` pass.

## Deliberately not in this slice / open gates

- **Device and fixture verification:** the emulator CI now exercises a generated
  WAV through the Media3 service and a generated one-page PDF with its Print
  action on API 26/28/35/36 and 16 KB images ([device-tests.md](device-tests.md)).
  The codec/container matrix (MKV, MOV, 3GP, OPUS, AMR, AVI hand-off), PiP
  enter/exit, notification-permission refusal, background/lock-screen controls,
  service stop after task removal, and PDFium fidelity/password/search/night/
  large/malformed fixtures still require the owner's phone pass.
- **Signed release and device numbers:** the unsigned R8 release build is
  measured on the VPS; signing, signed-artifact size verification and physical
  16 KB hardware remain open (the debug APK runs on 16 KB emulator images).
  First-frame/start, memory and jank numbers still need the reference device;
  the debug APK is not release-size evidence.
- **Controls not yet exposed:** queue reordering and audio/subtitle delay are
  not implemented in this slice; Media3 1.11.1 exposes no subtitle-offset player
  API, so that item needs a separate approach or an explicit hand-off decision.
  External subtitle grants are temporary for the open file, not persisted
  across process death.
- **Phase 3:** HTML/SVG Safe/Web mode, the full Markdown reader, local Office
  preview, the isolated document host and folder browsing remain Phase 3.
