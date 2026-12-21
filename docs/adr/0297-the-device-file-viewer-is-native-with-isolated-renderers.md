# The device file viewer is native with isolated renderers

**Status:** proposed 2026-12-21, awaiting owner approval. Amends
[ADR-0246](0246-one-viewer-draws-every-file-inside-the-app.md). It does not reopen
[ADR-0281](0281-the-android-app-ships-the-bundled-web.md) for product surfaces or
reintroduce the native ports retired by [ADR-0296](0296-retire-the-remaining-hidden-native-ports.md).
Work order: [file-viewer.md](../mobile/file-viewer.md).

## Context

The installed app cannot be chosen from another app's **Open with** or **Share** sheet for a device
file. Its manifest declares the launcher, the site's App Links and the OAuth return only, with no
file-viewer activity and no storage permission. Inside the app, the existing viewer is React inside
the bundled Capacitor WebView (`frontend/ui/viewer/**`, ADR-0246): it reads chat attachments,
assistant files, Community images and generated files. It cannot read a SAF grant, persist or edit
a local file, inspect an APK, or run media while the WebView is suspended.

The owner wants رؤيَة رقَميَّة to be a native option for any file on the device across images,
audio, video, PDF, HTML, Markdown, `.env`, APK and Office documents, with every entry point (Open
with, Share, multiple share, SAF picker, folder browsing, remote links, a default-app shortcut),
full offline use and explicit online use. The owner also chose three additions to the initial
recommendation: `.env` files are editable, the viewer speaks Arabic and English with a light theme,
and APK archives can be installed through the system installer.

Three facts from the existing tree shape the decision:

- The app targets API 36 with a minimum of API 26. It is a Compose shell over a bundled React
  document, with a 20 MiB release-APK budget written before bundling and a real 1.18.0 APK of
  22,273,081 bytes under the 50 MB upload ceiling.
- Media3 is pinned at 1.8.0, Coil at 2.7.0 and the system WebView floor at 111. In December 2026
  Media3's stable release is 1.11.1 with Compose-first UI modules, Coil 3.7.0 is current, Android 16
  enforces edge-to-edge drawing and predictive back, and Google Play's 16 KB page-size compatibility
  requirement reaches native libraries on 1 February 2027.
- ADR-0246 rejected a Kotlin viewer for in-app chat files because the WebView could draw every one
  and a second UI would need the parity and visual gates. That argument does not apply to an
  OS-facing viewer that has no web page to mirror and cannot safely run untrusted files in the
  app's session-bearing WebView.

## Decision

1. **A separate OS entry point, not a product route.** Add an exported Compose
   `FileViewerActivity` plus a dedicated `:fileviewer` document host in the existing application.
   It accepts only granted `content://` URIs: `ACTION_VIEW` and share for any MIME type, plus an
   internal SAF picker, folder-grant and launcher-shortcut entry. It rejects `file://`, http(s), resource
   and non-content URIs. Remote URLs are opened explicitly inside the viewer, never by claiming a
   browser filter. The launcher `ShellActivity`, bundled document and app routes do not change, and
   the viewer is not a product surface in `screens.json`, `parity-plan.json` or `NativeSurfaces`.

2. **The renderer follows the content's real engine.** Native Compose draws images, text and
   `.env`, the APK inspector and the unknown-file fallback. Media3 draws audio and video, including
   background audio and video picture-in-picture. A hardened document host draws only formats whose
   correct engine is a browser: PDF through the existing PDF.js viewer, HTML, SVG, Markdown and
   local Office extraction. The document host is never the app's Capacitor WebView or MainActivity
   WebView, has no JavaScript bridge to app code, shares no app cookie jar or session, loads only
   bundled viewer assets plus the selected file, and blocks network and file access by default.

3. **Broad filters, fail-closed classification.** Because the product requires the app to appear
   for any file's Open-with menu, the manifest claims `*/*` for view and share on `content`
   streams. The viewer classifies by extension, MIME type and content signature, never by the
   sender's MIME claim alone, and routes unsupported or malformed content to the fallback screen.
   Every incoming URI is validated and counted before display; no intent is forwarded, and no URI
   grant is persisted unless the user explicitly keeps it or uses a SAF picker that grants it.
   No broad storage permission or file scan is added.

4. **SAF grants, bounded caches and local-only memory.** Local files are read through the grant
   Android gave the viewer; temporary app-private copies are allowed only when a renderer needs a
   real descriptor or stream, are bounded, and are cleared after use. A user-picked SAF folder
   grants access for folder browsing and sibling HTML/Markdown assets, subject to Android 11+'s
   restriction on the Download directory and storage-volume roots. Recents and playback positions
   are local-only, contain no file bytes, never leave the device, exclude `.env` and credential-like
   files, and are excluded from Android backup and device transfer.

5. **Read-only by default, with named writes.** Viewing, sharing, saving a copy, printing where the
   renderer can page it, and handing a file to another app are allowed. Editing and deleting the
   original are not. Two exceptions are explicit:
   - **`.env` can be edited.** Values are masked until revealed; editing opens a separate mode with
     an explicit Save, never autosave. Save writes through a write URI grant or a Save As picker,
     preserves the original if the write fails, and blocks screenshots and Recents previews.
   - **An APK can be installed.** Inspection is read-only and is the default. Installation is a
     separate action through Android's PackageInstaller with its own confirmation, showing the
     archive's SHA-256 and signing certificate; the viewer never installs silently and makes no
     "safe" claim. The existing `REQUEST_INSTALL_PACKAGES` permission remains self-update's for
     direct distribution; a future Play-distributed variant must declare this core feature or
     exclude it.

6. **Offline first; online is explicit.** Every supported local type opens, renders and plays with
   the radio off. Remote file URLs are an explicit viewer action; authenticated URLs come only
   from an explicit caller flow and are never stored with their credentials. Downloading for
   offline use is a named action with a size confirmation and a quota. Remote assets inside local
   HTML or Markdown load only after a per-file opt-in. Local files are never uploaded to the site
   for extraction, and no recents or playback history syncs through the account.

7. **The 2026 platform baseline is part of the gate.** Use Compose-first UI, Media3 1.11.1's Compose
   UI modules, Coil 3.7.0 (or the current stable verified in the first phase), edge-to-edge insets
   and predictive back on API 36, responsive layouts without orientation locks above 600 dp,
   baseline profiles, and no native library that is not vetted for 16 KB page sizes. WebView-backed
   content keeps the existing WebView 111 floor; a separate process with its own WebView data
   directory is used on API 28+, with the documented reduced-isolation fallback on API 26-27.

8. **The React viewer stays; convergence comes later.** ADR-0246's React viewer remains the
   browser and bundled-document renderer. Once the OS-facing viewer passes its device gates, the
   Android in-app file doors may call the native viewer through a Capacitor bridge and one shared
   capability contract, while the website keeps the React renderer. That convergence is its own
   phase and must preserve ADR-0246's rule that private chat bytes are never persisted.

## Considered options

- **Reuse the existing React viewer in the app's main WebView.** Rejected: untrusted files would
  enter the document that holds the member's session and JavaScript bridges, and the WebView still
  could not draw native background media, an APK inspector or a local editor safely.
- **A Kotlin/Compose renderer for every format.** Rejected: HTML, PDF and Office need a layout or
  document engine; a native PDF engine either loses PDF.js features or adds a large native
  dependency under the 16 KB page-size rule. Native where Android is strong, isolated WebView where
  a document engine is the real renderer is both safer and smaller.
- **One isolated WebView application for every file.** Rejected: native images, local video,
  background audio, APK inspection and editing do not need Chromium's startup and memory cost.
- **Exact MIME and extension filters only.** Rejected by the product requirement that the app
  appear for any file. The broad claim is paired with signature checks and a fallback so it cannot
  route unsupported bytes into a rich renderer.
- **Broad storage permissions or a file-manager surface.** Rejected: SAF is the current Android
  model and the viewer does not need to own the device's filesystem.

## Consequences

- The app gains a real OS file role without turning a product route native, adding a web route or
  reopening the retired Kotlin ports. The APK grows by the native viewer, its dependency delta and
  the bundled document-renderer assets; it must stay below the 50 MB upload ceiling and a measured
  release ceiling set in phase 0.
- There are two viewer implementations until convergence: the React viewer for the web and bundled
  document, and the native viewer for OS-opened files. Shared fixtures and the capability table
  keep classification and policy aligned; neither is forced into the other client's parity gate.
- A universal `*/*` claim puts رؤيَة in every app chooser. The fallback screen, signature checks and
  intent validation are therefore product-critical, not edge cases.
- Installing arbitrary APKs is the highest-risk action in the feature. It is allowed only through
  the system installer and only after the phase 4 security gate; direct distribution keeps the
  existing update permission, while a Play variant would need a separate policy decision.
- The API 26-27 WebView fallback is weaker isolation than API 28+. Native categories remain fully
  isolated on every supported API; the reduced mode is documented and tested rather than implied.
- `.env`, APK and document security boundaries must be exercised with hostile fixtures, not just
  happy-path screenshots. Performance budgets are provisional until phase 0 measures the reference
  phone and WebView floor.

## What this does not decide

- **iOS** or any non-Android file association.
- **App-wide English or a light shell theme.** The owner asked for English and light in the viewer;
  the existing app shell remains Arabic and dark until a separate product decision.
- **Replacing or deleting the React viewer** or any site surface.
- **Exact third-party decoders** for TIFF, HEIC/HEIF on API 26-27, AVI or exotic codecs. Each is
  accepted only after the phase 0 licence, security, 16 KB alignment and format-support check.
- **Cloud-synced recents, bookmarks or accounts**; the feature is local-first and account-free by
  default.
