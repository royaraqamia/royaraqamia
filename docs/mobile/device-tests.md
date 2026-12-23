# Android device tests in CI

**Status:** emulator-backed device checks run on GitHub Actions 2026-12-21
(`.github/workflows/android-device-tests.yml`). The VPS has no `/dev/kvm` and no
`binder`/`ashmem`, so the emulator runs on a hosted Linux runner with nested
KVM instead. Physical-device checks remain the owner's release sign-off (below).

## Workflow

`Android Device Tests` runs on pull requests that touch `android/**`,
`capacitor.config.ts`, shared contracts/viewer fixtures or the scripts the
native build reads, and on `workflow_dispatch`. It does not run on web-only
changes.

The matrix covers five x86_64 emulators:

- API 26, API 28, API 35 and API 36 on `google_apis` — ordinary 4 KB pages
  (`getconf PAGE_SIZE` = `4096`).
- API 36 on `google_apis_ps16k` — the official 16 KB page-size image
  (`getconf PAGE_SIZE` = `16384`). The API 35 16 KB image was dropped from
  the hosted matrix after repeated `system_server` native crashes during boot
  and tests; API 35 still runs on 4 KB pages.

Each job installs Node 24, JDK 21, Android SDK 36, enables `/dev/kvm` with the
hosted-runner udev rule, runs `npm run android:sync`, builds the debug and
androidTest APKs, boots a headless Pixel 5 AVD with SwiftShader and KVM
(`-accel on`), verifies the expected page size via `scripts/android-device-tests.sh`,
and runs `:app:connectedDebugAndroidTest`. The 4 KB jobs request 3 GB of emulator
RAM and the 16 KB job 6 GB (the Google APIs 16 KB images need the headroom to
avoid lmkd pressure). The debug APK build retries a transient Maven Central 429
before failing the job. JUnit reports, logcat, screenshots
and UI hierarchy dumps (on timeout) are uploaded as artifacts even on failure.
The runner has 4 vCPU / 16 GB for public repositories; GitHub documents nested
KVM as experimental, so the job asks for acceleration explicitly and a runner
without `/dev/kvm` fails loudly.

## What runs now

`ViewerDeviceTest` exercises the real exported `FileViewerActivity`, the
isolated document host and the Capacitor bridge on the emulator:

- **Native renderers:** text, generated PNG image, `.env` masking with reveal
  through the top overflow menu, audio via Media3 (a generated WAV plays), and
  PDF via PDFium (a generated one-page PDF reaches `Page 1 of 1`).
- **Document host:** HTML in Safe mode with the Open as web page dialog, DOCX
  Office preview in the isolated `:fileviewer` process, and a check that the
  document error page is absent (old WebViews below 111 show the documented
  outdated state instead).
- **Fallbacks and boundaries:** an unknown binary shows the unsupported
  fallback, a `file://` intent is rejected, and an invalid `.apk` shows the
  package-inspection error.
- **APK inspection:** the installed debug APK is copied as a fixture; the
  viewer parses it, shows the `Install` action and package details, and opens the
  confirmation dialog without installing anything.
- **Entry points and transfer:** the Settings screen and Open link dialog open
  from their exported actions; a loopback HTTP download feeds an explicit
  offline-shelf save, open and delete round-trip on the device.
- **Phase 6 bridge:** a debug-only `BridgeHarnessActivity` registers the real
  `FileViewerPlugin` on a Capacitor bridge, loads `bridge-harness.html` from the
  localhost server, and proves real Capacitor injection opens the native viewer
  with a transient text source; pressing Back removes the bridge cache. The
  harness is skipped on WebViews below the shell's 111 floor.
- **Shell launcher:** `ShellLauncherTest` continues to verify the launcher entry.

## What still needs a physical phone

The emulator matrix cannot replace hardware-specific sign-off: RMX3195
cold/warm first-frame and start budgets, memory/jank on the reference device,
physical 16 KB hardware, real speaker/headphone background audio and PiP
behaviour, codec/OEM quirks, the system chooser/installer/print spooler and
TalkBack ergonomics. Those stay on the owner's short release checklist; routine
viewer and bridge regressions are caught on every native pull request before
the phone is needed. The owner approved enabling `nativeDoors` on 2026-12-22;
door-by-door verification on the signed build is recorded across the RMX3195
1.20.3 and 1.20.4 passes in
[file-viewer-phase-6.md](file-viewer-phase-6.md), including the audio, remote
`.env`, chat send, large-video and native-door results. The queue reorder/
subtitle delay, direct remote streaming and Play variant decisions remain
owner decisions recorded in `docs/mobile/file-viewer.md`.
