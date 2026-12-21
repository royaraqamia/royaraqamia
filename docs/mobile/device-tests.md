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

The matrix has two API 35 x86_64 emulators:

- `google_apis` — ordinary 4 KB pages (`getconf PAGE_SIZE` = `4096`).
- `google_apis_ps16k` — the official 16 KB page-size image
  (`getconf PAGE_SIZE` = `16384`).

Each job installs Node 24, JDK 21, Android SDK 36, enables `/dev/kvm` with the
hosted-runner udev rule, runs `npm run android:sync`, builds the debug and
androidTest APKs, boots a headless Pixel 5 AVD with SwiftShader and KVM
(`-accel on`), verifies the expected page size via `scripts/android-device-tests.sh`,
and runs `:app:connectedDebugAndroidTest`. JUnit reports, logcat and screenshots from
`cache/device-screenshots` are uploaded as artifacts even on failure. The
runner has 4 vCPU / 16 GB for public repositories; GitHub documents nested KVM
as experimental, so the job asks for acceleration explicitly and a runner
without `/dev/kvm` fails loudly.

## What runs now

`ViewerDeviceTest` exercises the real exported `FileViewerActivity` and the
isolated document host on the emulator:

- a text file renders its title and content;
- a generated PNG renders through the native image stage;
- an `.env` file masks values and reveals them after the button;
- an HTML document opens the `:fileviewer` document host in Safe mode and shows
  the Open as web page confirmation dialog;
- a `file://` intent is rejected with the viewer's error screen, not opened;
- a transient `ViewerBridge` text session is handed to the viewer through its
  FileProvider grant and removed when the viewer closes.

`ShellLauncherTest` continues to verify the launcher entry.

## What still needs a physical phone

The emulator cannot replace hardware-specific sign-off: RMX3195 cold/warm
first-frame and start budgets, memory/jank on the reference device, physical
16 KB hardware, real speaker/headphone background audio and PiP behaviour,
codec/OEM quirks, the system chooser/installer/print spooler and TalkBack
ergonomics. Those stay on the owner's short release checklist; routine viewer
and bridge regressions are caught on every native pull request before the
phone is needed.
