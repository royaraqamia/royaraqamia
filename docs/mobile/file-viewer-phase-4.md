# The device file viewer: Phase 4 report

**Status:** Phase 4 APK inspection and system-installer flow landed 2026-12-21.
The owner waived the Phase 0 desk-only device gates for the earlier native
phases; device install, PackageInstaller-confirmation and hostile-APK fixture
gates remain open and are recorded below. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md).
Work order: [file-viewer.md](file-viewer.md).

## What shipped

- **APK screen.** A new `ViewerApkUi.kt` screen replaces the unsupported
  fallback for `ViewerKind.APK`. It shows the app icon/label, package name,
  version name and code, minimum and target SDK, archive and unpacked sizes,
  full archive SHA-256, signer certificate SHA-256 and SHA-1 fingerprints,
  requested permissions with localized names for the common Android
  permissions, component counts (activities, services, receivers, providers),
  exported markers, and a bounded component list. It warns when the package is
  debuggable. Install is the primary full-width action with a confirmation
  dialog that repeats the package, version, SHA-256 and first certificate
  fingerprint before anything opens.
- **Split sets.** When a base APK and its splits are selected together, the
  viewer checks that they share package, version code and signing certificate
  set, groups them into one split set, lists each part's size and SHA-256, unions
  permissions/components, and installs the whole set through one
  PackageInstaller session. A split picked without its base or with mismatched
  version/signer is refused with an explicit error and no install action.
- **Bounded staging and archive validation.** `ViewerApk.kt` stages selected
  content URIs into app-private `cacheDir/viewer-apk/<token>/` using fixed
  `0.apk` names while hashing SHA-256. Caps are 256 MiB per APK and 512 MiB per
  selection; ZIP central-directory checks refuse oversized/unreadable archives,
  more than 100,000 entries, more than 2 GiB declared unpacked bytes, non
  stored/deflated entries, missing manifests and unreadable manifest streams
  without inflating the archive. PackageManager archive parsing then requires
  valid package/app metadata and a signer; unsigned or malformed archives show
  an explicit error state instead of enabling Install.
- **System installer flow.** `ViewerApkInstaller.kt` mirrors the existing
  updater rules: it checks `canRequestPackageInstalls()` before launching; if
  Android refuses the source, the viewer shows a dialog that opens the app's
  "Install unknown apps" settings screen and keeps the viewer open. A single
  APK is handed to the system installer as a temporary FileProvider content URI
  (`viewer-apk/` cache path, `FLAG_GRANT_READ_URI_PERMISSION`, `ClipData`) with
  the legacy `ACTION_INSTALL_PACKAGE` fallback. A split set is written part by
  part into a `PackageInstaller` session (`MODE_FULL_INSTALL`, total size,
  `USER_ACTION_REQUIRED` on API 31+, local source on API 33+) and committed
  through a PendingIntent to the unexported `ViewerInstallReceiver`. The
  receiver launches Android's own confirmation `EXTRA_INTENT` when
  `STATUS_PENDING_USER_ACTION` arrives and cleans up on success, cancel or
  failure. The installer is never invoked silently and no "safe" claim is
  shown.
- **Freshness and cleanup.** Before every launch, `ensureStaged` verifies the
  cached copy hash and re-stages missing bytes from the still-granted content
  URI, refusing changed bytes with a `CHANGED` outcome. Staging is removed on a
  new load, viewer close/`onDestroy`, return from a single-APK install hand-off,
  low-memory trim (unless an install hand-off is in flight), installer result,
  and startup expiry of sessions older than 24 hours. The PackageInstaller
  receiver exports nothing and records only the status code for the viewer's
  result notice — never a package name, file name, URI or token.
- **Entry filters and manifest.** Added
  `application/vnd.android.package-archive` to the curated VIEW, SEND and
  SEND_MULTIPLE filters for content URIs. Declared
  `.viewer.ViewerInstallReceiver` with `android:exported="false"` and added
  the `viewer_apk` FileProvider cache path. No permission was added;
  `REQUEST_INSTALL_PACKAGES` remains the existing self-update permission.
  APKs remain excluded from recents by `ViewerStore`.

## Verification

- `:app:compileDebugKotlin` passes; `:app:assembleDebug` succeeds with
  generated document assets (debug APK **66,193,931 bytes**, 461,586 bytes above
  the Phase 3 debug build's 65,732,345 bytes; unminified debug is not a
  release-size figure). The merged manifest contains the disabled universal
  alias, the unexported `ViewerInstallReceiver`, the `:fileviewer` document host,
  the APK MIME filter in all three viewer filters, and the same permission set
  as before (no new permission).
- Touched Android JVM/Robolectric tests: **38 tests, 0 failures** —
  `ViewerApkTest` (17: stream copy/hash/caps, ZIP fixtures, fingerprint
  formatting, package-name validation, split filename heuristic, split
  grouping/mismatch/alone cases, permission/failure mappings, token cleanup and
  expiry), `ViewerApkRobolectricTest` (13: PackageManager archive mapping,
  unsigned/invalid/missing-app refusal, component cap, split metadata, staging
  restage/refusal, oversized/malformed/fake-package failure, store result and
  receiver cleanup on result/cancel/unlaunchable pending action) and
  `ViewerStoreTest` (8 existing store/recents/resume cases).
- Renderer assets were built with `npm run document:build` for the APK proof.
  Android checks ran with the worktree's own `npm ci --prefer-offline`
  dependencies; no release/R8 build was run locally.
- Repository gates for the touched files pass: `npm run typecheck`,
  `lint:fix`, `format`, `check:branch-base`, `check:copy`, `check:parity`,
  `check:arabic`, `check:digits`, `check:tokens`, `check:surfaces` and
  `check:native-manifest`.

## Security review

- **Input boundary.** Only the existing validated `content://` intent work flows
  into the APK path; staging reads through `ContentResolver` into app-private
  cache, never passes an external path to PackageManager, and uses fixed staged
  file names unrelated to the provider's display name. Display strings are
  control-stripped and length-bounded.
- **Parser/archive bounds.** Archive inspection does not inflate entries and
  caps entry count, declared unpacked size, per-file and selection byte totals.
  PackageManager remains the manifest/resource parser; malformed, missing
  manifest, oversized and unsigned fixtures fail closed before Install is
  enabled.
- **Installer boundary.** Install always starts from an explicit Compose
  confirmation; the separate system confirmation is never bypassed.
  "Install unknown apps" refusal keeps the viewer open and only opens Settings.
  The FileProvider grant is limited to the staged cache file for the launch.
  The split-set PendingIntent targets an unexported receiver; mutable PendingIntent
  is used only where PackageInstaller must attach its status/EXTRA_INTENT on API
  31+, and staged bytes are re-hashed before use.
- **Data/log hygiene.** No file name, path, URI, package name or document text
  is logged. The install-result store holds only the integer status and time.
  APKs do not enter recents. Temporary copies are bounded and cleaned on close,
  trim, result and expiry.
- **Known open security/device gates.** The emulator CI exercises the real
  PackageManager archive parse for the installed debug APK and an invalid APK,
  shows the Install details and confirmation dialog without installing, and
  covers API 26/28/35/36 including 16 KB images ([device-tests.md](device-tests.md)).
  The actual system installer confirmation/result flow, PackageInstaller
  `EXTRA_INTENT` launch from a receiver on every API 26–36, split-set
  install/rollback, wrong-signer update, cancel/permission-refused paths,
  provider-renamed split files and hostile fixtures remain for the owner's
  physical-device pass. OEM installer differences are likewise device-gated.
  The existing broad cache FileProvider root (`my_cache_images` path `.`) predates
  this phase and was not changed.

## Play-distribution decision

`REQUEST_INSTALL_PACKAGES` is already declared by the shell for direct
self-updates (ADR-0044), which already rules the current direct-distribution
APK out of a Google Play listing without a separate policy decision. Phase 4
adds no new permission and no silent updater; it reuses the same system-installer
capability for the explicit viewer Install action. The recorded decision is:
**direct distribution remains the channel, and this report makes no claim that
a Play variant may ship the APK-install action as-is.** A future Play-distributed
variant must either declare this core feature under Play policy and obtain the
required approval, or build a viewer variant that excludes APK installation;
that is a separate product/owner decision, not assumed here.

## Deliberately not in this slice / open gates

- Phase 5 delivery polish: folder browser UI and persisted tree grants, explicit
  remote URL opening, `ACTION_SEND_MULTIPLE` gallery/queue refinement, offline
  download shelf/quota/clear, print/save/share/open-with polish, default-app
  settings shortcut, adaptive large-screen/keyboard/mouse/accessibility pass,
  final release-size and baseline-profile gate.
- Phase 6 Capacitor/native bridge convergence with the in-app React viewer.
- All Phase 1–4 device/security gates remain open as listed in the Phase 0–3
  reports; none is promoted to device-verified by this VPS-only slice.
