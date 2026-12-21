# The device file viewer: order of work

**Status:** proposed 2026-12-21, awaiting owner approval. Decision:
[ADR-0297](../adr/0297-the-device-file-viewer-is-native-with-isolated-renderers.md), which amends
[ADR-0246](../adr/0246-one-viewer-draws-every-file-inside-the-app.md). This is the work order for
making رؤيَة رقَميَّة a native Android file viewer, not a new product route.

## Owner decisions

The owner accepted the recommendation with three changes. These are the requirements this plan is
measured against:

- **Entry points:** Android **Open with**, **Share**, share of multiple files, in-app file picker,
  folder browser, explicit remote links, an in-app shortcut to Android's "Open by default" screen,
  and a launcher/viewer entry for opening a file, folder or link.
- **Formats:** the current viewer kinds plus SVG, HEIC/HEIF, TIFF, OPUS, AMR, MKV, MOV, AVI, 3GP,
  Office documents (DOCX, XLSX, PPTX, ODS) and a generic unsupported-file screen. PDF, HTML, Markdown,
  `.env`, APK, images, audio and video are all in scope.
- **Behaviour:** every supported local type works fully offline; remote file URLs and explicit
  offline downloads work online; media has in-screen controls, background audio, video
  picture-in-picture, resume position and queueing.
- **Owner changes to the initial recommendation:** `.env` is editable with an explicit save; the
  viewer supports Arabic and English and a light/system/dark theme; APK files may be installed
  through Android's package installer after explicit confirmation.
- **Everything else remains as recommended:** read-only viewing by default, no broad storage
  access, no account requirement, no cloud recents, no server upload of local documents, no
  deletion of originals, and no install of an APK from the viewer except the confirmed system flow.

### Not in this work

iOS, an app-wide English or light shell, replacing the React viewer for the website or bundled
document, editing any file other than `.env`, PDF authoring/annotation, Office pixel-perfect
layout, OCR, video transcoding, cloud-synced recents and scanning the whole device.

The existing bundled product routes and their `docs/mobile/screens.json`,
`docs/mobile/parity-plan.json` and `docs/mobile/parity.json` rows do not change. This viewer is an
OS component, not a port of a web page.

## Shape

```
external app / chooser / share / SAF / app shortcut
                       |
             FileViewerActivity  (main process, Compose host)
                       |
        validate intent -> classify content -> route
             |                              |
   native renderers                 DocumentViewerActivity (:fileviewer process)
   images, audio, video             hardened WebView host + bundled viewer assets
   .env/text, APK, unknown          PDF.js, HTML/SVG sandbox, Markdown, local Office
             |                              |
      shared ViewerChrome (Compose), actions, errors, language and theme
```

The host owns screen state and actions. Content classification and renderer selection are one
service, not conditions scattered through composables; file access, metadata and recents are behind
repositories/readers; renderers receive a normalized request and cannot launch arbitrary intents.
The existing `controller -> service -> repository/client` convention applies to the new Kotlin
layers as it does to the rest of the Android app.

- **`FileViewerActivity`** is the single exported entry point. It validates the intent, normalizes
  its inputs, resolves display metadata and dispatches to a native renderer or explicitly starts
  the document host. It never forwards an incoming `Intent`.
- **`DocumentViewerActivity`** lives in `:fileviewer`, is `exported="false"`, and draws its own
  Compose chrome around one WebView. It has no Capacitor, no app JavaScript interfaces, no app
  session/cookie use and no `AppGraph` dependency.
- **One `ViewerRequest` shape** carries the validated action, URIs, MIME hint, display name, source
  kind (local grant, picker, remote, downloaded copy), read/write capability and a short-lived
  session token. It is the only information a renderer receives.
- **One `ViewerFormat` table** in Kotlin chooses the renderer and accepted extensions/MIME types.
  The classifier may use extension, MIME hint and a bounded magic-byte sniff; it never chooses a
  rich renderer from a sender's MIME claim alone.

## Entry points and intent contract

| Entry                                   | Behaviour                                                       | Contract                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Open with (`ACTION_VIEW`)               | One granted file opens the viewer                               | `content` scheme only; `*/*` filter because universal Open with is required; any extras ignored; `file`, `http(s)`, `android.resource` rejected |
| Share (`ACTION_SEND`)                   | One shared content stream opens                                 | `EXTRA_STREAM` or `ClipData`; `content` scheme only; missing stream is an error state, never a crash                                            |
| Share multiple (`ACTION_SEND_MULTIPLE`) | Selected files open in a gallery/queue                          | `EXTRA_STREAM`/`ClipData`; capped count and per-item validation; unsupported items stay in the list with per-item fallback                      |
| In-app file picker                      | `ACTION_OPEN_DOCUMENT` or `ACTION_OPEN_MULTIPLE_DOCUMENTS`      | User-granted URIs; persist a grant only after an explicit keep-for-later/offline choice                                                         |
| Folder browser                          | `ACTION_OPEN_DOCUMENT_TREE` from an in-app entry                | Reads only under the chosen tree; shows files it can classify; never scans outside the grant                                                    |
| Remote link                             | Explicit "Open link" in the viewer/picker door                  | `http(s)` only; visible host; no URL credentials in recents/logs; redirects to `file`/`content` rejected                                        |
| Launcher/static shortcuts               | Open a file, open a folder, open a link, open viewer settings   | Uses an unexported entry activity or an explicit intent; shortcuts do not add a web route                                                       |
| Open by default                         | A settings row opens the platform's per-app default-open screen | Never a blocking prompt, never an auto-set handler; falls back to app details when the platform screen is unavailable                           |

Broad `*/*` filter behaviour is deliberate: the app appears in every file's chooser. The first
frame must therefore be the native host (or a clear unsupported state), never a WebView crash or
blank screen. None of these filters is enabled in a shipped release until the native host and
fallback pass phase 1.

External Open with/Share launches should finish back to the calling app; launcher shortcuts open
the viewer in its own task. The implementation uses standard launch behaviour rather than a task
hijack, and tests both cold-start and already-running paths. `FileViewerActivity` does not become a
second home screen or show the app's bottom navigation.

## Renderer matrix

| Class                 | Content                                          | Engine and defaults                                                                                                                          | Limits / notes                                                                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Images                | JPEG, PNG, WebP, GIF, BMP, AVIF, HEIC/HEIF, TIFF | Compose image stage with Coil 3 (or verified stable), sampled decode, pinch/double-tap zoom and pan; animated formats keep their animation   | Decode to viewport; no full-resolution bitmap kept for every image; HEIC/HEIF works where the platform decoder supports it and API 26-27 is covered only by a vetted decoder proven in phase 0; TIFF uses a vetted decoder or explicit unsupported state; SVG is a document, never an image element |
| Text / `.env`         | `.env`, plain text and readable code extensions  | Compose read-only text view; `.env` adds masked values, reveal toggle, search and an explicit edit mode                                      | Text read cap 2 MiB and 2,000 lines for display; larger files show a truncation notice and remain downloadable; `.env` editing is bounded to a safe editable size and never autosaves                                                                                                               |
| Audio                 | WAV, MP3, M4A/AAC, OGG, OPUS, WebM, FLAC, AMR    | Media3 Compose UI; play/pause, seek, ±10s, speed, queue, resume; background `MediaSessionService`                                            | Local playback is offline; notification and lock-screen controls; verify and record playback survival plus the visible foreground-service/task-manager notice when notification permission is refused on API 33+; no audio bytes stored                                                             |
| Video                 | MP4, WebM, OGG, MKV, MOV, AVI, 3GP               | Media3 Compose UI; same controls, captions for embedded tracks, queue/resume, Activity PiP                                                   | PiP uses platform APIs; auto-enter on API 31+ and explicit enter on 26-30; unsupported AVI/codec combinations show an explicit unsupported state with "Open with another app", never a silent black screen; format/codec support is proven phase 0                                                  |
| PDF                   | `application/pdf`                                | PDF.js in the hardened document host over bounded stream/range reads                                                                         | Reuse the existing viewer capabilities: password prompt, search, thumbnails, page jump, fit-width/fit-page/zoom, rotate, per-page retry; do not load an entire large PDF into JS memory; document links never auto-launch another app                                                               |
| HTML / SVG            | `.html`, `.htm`, `.svg`                          | Sandboxed document host; scripts, forms, file access and network off by default                                                              | Inline CSS and locally granted sibling assets work; per-file opt-in can enable scripts and/or network after a visible warning; no app cookies, bridge or origin access; SVG never takes the native image path                                                                                       |
| Markdown              | `.md`, `.markdown`                               | Trusted local renderer in the document host: GFM tables, task lists and code blocks; raw HTML disabled; remote images blocked; source toggle | Local relative images load only under a folder grant; frontmatter, math and Mermaid are not v1 deliverables; unknown extensions fall back to source text                                                                                                                                            |
| Office documents      | DOCX, XLSX, PPTX, ODS                            | Local-only extraction and rendering in the document host; text/tables/sheets are the product, not pixel-perfect pages                        | Never upload a local private file to the site for extraction; bounded zip/XML parsing, cell/sheet/page caps and a visible truncation notice; macros and remote references never execute                                                                                                             |
| APK                   | `application/vnd.android.package-archive`        | Native PackageManager inspection; optional explicit install through the system installer                                                     | Manifest, package/version, SDKs, permissions, components, label/icon, sizes, SHA-256 and signing certificate fingerprints; split sets inspected when selected together; never claims "safe"; install only with confirmation                                                                         |
| Unsupported / unknown | Anything else                                    | Native fallback with icon/type, name, size, source and actions                                                                               | Share, save a copy, open with another app; never offered a rich renderer just because a MIME hint looked familiar                                                                                                                                                                                   |

Format support is data, so phase 0 turns this table into a fixture matrix tested on the reference
phone and emulators. A container or codec that does not pass is shown honestly as unsupported rather
than advertised as working.

## UX contract

- **First frame is native.** The Compose host paints before a renderer resolves or a WebView is
  created. Loading is a skeleton/progress state inside the viewer, not a blank activity.
- **Header:** back/close, display name, remote host or source marker, and the renderer's own toolbar.
  An overflow/info sheet shows type, size, source, modification time where the provider reports it,
  and available actions. It never shows filesystem paths or URL credentials.
- **States:** loading, ready, password-required, editing, unsupported, permission lost, deleted or
  changed file, retryable error and truncated-content notice. Errors keep the user in the viewer
  with a useful next action; they never crash back to the chooser.
- **Actions by kind:** read-only files allow copy text, share, save a copy, open with another app and
  print where the renderer can page the content. `.env` additionally allows edit/save. APK
  additionally allows install through the system installer. No delete action exists.
- **Media:** controls stay reachable in portrait, landscape and PiP; queue and resume are local;
  background-audio notification uses the viewer's own channel and does not collide with the Quran
  or chat-audio services; PiP controls work while the WebView is absent.
- **Documents:** PDF toolbar and Markdown source toggle follow the existing viewer vocabulary;
  HTML opt-in is a per-file prompt with clear consequences and is off again next time; external
  links require an explicit "Open in browser/app" action.
- **Language and direction:** Arabic and English string resources; RTL/LTR applied at the root per
  choice. The default follows the device when it is Arabic or English, otherwise Arabic; the
  viewer's override is stored only for the viewer. This does not change the app shell's language.
- **Theme:** System, Light and Dark choices, defaulting to System; the light palette comes from
  `shared/tokens/tokens.json`'s existing `colorLight` source, emitted for Compose by the token
  generator rather than hand-copied. Dark remains the product default when no viewer preference
  exists; the app shell stays dark until a separate product decision.
- **Accessibility:** TalkBack names for every control, 48 dp touch targets where the action is
  primary, visible focus, no colour-only state, AA contrast in light and dark, font scale up to
  200%, captions, reduced-motion handling and a focus order that follows reading direction.
- **Large screens and foldables:** edge-to-edge insets, no orientation lock, and an adaptive layout
  above 600 dp (queue/thumbnail/controls beside the content rather than stretching the phone
  layout). Android 16 does not honour orientation and resizability restrictions there unless an app
  uses the temporary opt-out; this viewer does not use it, so the layout is designed for that from
  the first screen.
- **Back and PiP:** predictive back and the system back gesture close the viewer to its caller;
  while in PiP, Back closes PiP first. No legacy `onBackPressed` override.

## Security and privacy boundaries

| Boundary           | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Incoming intents   | Validate action, scheme, URI count, MIME hint and flags before use; accept only granted `content` URIs; reject `file`, `http(s)` and resource URIs as file inputs; never forward the original `Intent`; ignore unneeded extras. A URI grant is not persisted unless the user uses a SAF picker or explicitly keeps the file/local copy.                                                                                                                                                                                 |
| Web content        | `:fileviewer` process on API 28+ with `WebView.setDataDirectorySuffix` before its first WebView; no Capacitor, no JavaScript interface, no app cookie/session, no file access, no content access, no mixed content, network blocked by default. The API 26-27 fallback is a documented reduced-isolation mode in the same hardened WebView configuration; if phase 0 cannot prove the boundary on those versions, the owner chooses between raising the document-renderer floor to API 28 and adding a native renderer. |
| Local streaming    | Document bytes are served to the WebView by request interception/streaming from the app's own code, not by enabling `file://` access or exposing a network server. Range requests for PDF.js are answered with bounded streams; every request is checked against the one session token for that document.                                                                                                                                                                                                               |
| Network            | Local viewing makes no network request. Remote opens and offline downloads are explicit. Remote HTML/Markdown assets are blocked unless the user opts in for that file; redirects from http(s) to file/content are rejected. No credentials in logs, recents or task labels.                                                                                                                                                                                                                                            |
| Sensitive files    | `.env` and credential-like files get masked values, no recent entry, excluded backup/transfer and `FLAG_SECURE` while open (screenshots and Recents previews blocked). The protection is scoped, not applied to every file. APK files are excluded from recents by policy; APK installation is separately confirmed.                                                                                                                                                                                                    |
| APK installation   | Validate the archive is readable before offering install; show SHA-256 and signer certificate fingerprints; launch only Android's system installer/PackageInstaller flow with a temporary content grant; never silently install or bypass "Install unknown apps"; if the user refuses the source permission, show the settings path and keep the viewer open.                                                                                                                                                           |
| Local storage      | Content DTOs are read through `ContentResolver`; no broad storage permission, no `MANAGE_EXTERNAL_STORAGE`, no media-library scan. Temporary copies live in a bounded app-private cache and are removed on close or trim; explicit offline downloads live in a separate user-managed shelf.                                                                                                                                                                                                                             |
| Telemetry and logs | No file names, paths, URIs, `.env` values, package names or document text in logs or failure reports. Report only class/size/error codes if a report is needed. Existing app reporting must not gain a new payload field from this feature.                                                                                                                                                                                                                                                                             |

New permissions: none for reading local files. Background playback uses the existing media playback
and notification capability pattern; `REQUEST_INSTALL_PACKAGES` already exists for the app's own
updater and is reused only for the explicit system install action. No `READ_EXTERNAL_STORAGE`,
`WRITE_EXTERNAL_STORAGE`, `MANAGE_EXTERNAL_STORAGE`, photo-library permission or broad package
query permission is added.

## Storage, recents and offline copies

- **Temporary cache:** only for renderers that need a real descriptor or a bounded stream copy.
  It is app-private, bounded, cleared on viewer close and `onTrimMemory`/low storage, and never
  included in backup. A maximum cache budget is measured in phase 0.
- **Recents and resume:** local only, in viewer-private storage excluded from Android backup and
  device-to-device transfer. An entry holds display name, size, MIME, last-opened time and a hashed
  file identity; remote entries keep only the origin/path with query and fragments stripped. Resume
  stores position/duration only for audio/video. `.env`, credential-like files and APKs are excluded.
  The list is bounded (initial target: 50 recents, 100 resume rows), can be cleared in the viewer,
  and clears on the app's sign-out. Lost URI grants are dropped when next opened rather than
  breaking the viewer.
- **Folder grants:** persist only the folder URI permission the user picked in the folder browser.
  Do not keep individual sibling file grants when the tree grant already covers them; keep well
  under Android's 128 persisted-URI-grant cap.
- **Explicit offline downloads:** remote file/video/audio/PDF downloads go to a viewer-managed
  app-private shelf with a user-visible quota and per-file confirmation; a separate action saves a
  copy through Android's document picker for public storage. Deleting a shelf item is not deleting
  the original remote file. The shelf has no account sync and no automatic fetching.
- **No implicit retention:** no thumbnail index, no hidden copy of a private chat attachment, and no
  background crawl of a folder. ADR-0246's rule for private chat bytes stays untouched.

## Offline, online and network policy

- Local image, audio, video, PDF, HTML, SVG, Markdown, `.env`, Office, APK and unknown files open
  fully offline; the viewer must not wait for DNS or a connectivity check.
- Remote file URLs are an explicit viewer action, can stream through Media3/PDF.js/readers and may
  be downloaded for offline use after confirmation. A remote PDF, HTML, Markdown or Office file
  whose server does not permit the required stream/range/CORS access falls back to a visible
  download-then-open path. URLs with credentials are handled as opaque input, never persisted or
  displayed with the credential part.
- Remote assets in local HTML/Markdown are off by default. An opt-in is per file, shows what will
  load, never persists as a blanket permission and never opens a WebView with the app's cookies.
- Office extraction and Markdown rendering are local. No local file is sent to the website,
  assistant or server API for preview.
- No account is required to open a local/remote file in the viewer; no recents or playback progress
  syncs through the website account. Any future sync is a separate product decision.

## December 2026 platform and performance baseline

Checked 2026-12-21 against the current platform and library releases:

- **Android 16 / API 36** ([behavior changes](https://developer.android.com/about/versions/16/behavior-changes-16))
  enforces edge-to-edge drawing with no opt-out and enables predictive back animations by default;
  on displays at least 600 dp wide, orientation and resizability restrictions are not honoured
  unless the app uses the temporary opt-out. The viewer does not set that opt-out: it uses insets,
  `OnBackPressedDispatcher`/predictive back and an adaptive layout rather than a fixed portrait
  activity.
- **Media3 1.11.1** is the [stable release](https://developer.android.com/jetpack/androidx/releases/media3)
  (2026-11-25) with Compose UI modules (`media3-ui-compose`, `media3-ui-compose-material3`); the
  repository's 1.8.0 and Views-era `PlayerView` are not the 2026 baseline. Use the Compose modules in
  a `MediaSessionService` and verify the upgrade's size and API impact. Jetpack's separate PiP
  wrapper was still beta in late 2026; the viewer uses the stable platform PiP APIs
  (`setAutoEnterEnabled` on API 31+) rather than depending on a beta artifact.
- **Coil 3.7.0** is the [stable release](https://coil-kt.github.io/coil/changelog) (2026-12-08) and
  supports the app floor; the existing app is on Coil 2.7.0. The viewer uses one verified image
  pipeline, not two Coil majors side by side.
- **16 KB page sizes:** any new native library must have 16 KB-aligned load segments and packaging;
  Google Play's [update gate](https://developer.android.com/guide/practices/page-sizes) for native
  libraries reaches 1 February 2027. Prefer platform decoders and pure-Kotlin libraries; any
  TIFF/HEIC/AVI decoder is audited for licence, memory safety and 16 KB alignment before it can
  enter the APK.
- **WebView isolation:** multi-process WebView data directories are separated with
  `setDataDirectorySuffix` on API 28+; the document host is its own process there. The API 26-27
  fallback is a named risk with an explicit owner decision if the boundary cannot be proven.
- **SAF limits:** Android 11+ refuses `ACTION_OPEN_DOCUMENT_TREE` for the root of internal/SD
  storage and the Download directory itself ([SAF access](https://developer.android.com/training/data-storage/shared/documents-files)).
  The folder browser explains/works with a selected subfolder and always keeps individual-file
  picking available.

### Proposed budgets

These are proposed ceilings, not promises. Phase 0 measures the reference RMX3195 (Android 13,
Helio G85, 4 GB) and records the final numbers here before a feature phase exits.

| Measure                        | Proposed ceiling                                                                                                                                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Release APK                    | Stay under the 50 MB Supabase Storage upload ceiling; initial target at most 30 MiB with every added megabyte accounted for against the current 22,273,081-byte APK                                                                        |
| Native viewer first frame      | Within the existing shell launch budgets on the RMX3195: 550 ms cold / 300 ms warm to a drawn Compose frame, with no WebView process created for native formats                                                                            |
| Native image/audio/video start | Proposed first content/audio under 500 ms and first video frame under 800 ms for the phase 0 fixtures (12 MP JPEG, 1080p MP4, 5 MB MP3); confirmed by measurement                                                                          |
| Document viewer                | Native chrome drawn within the host budget while the WebView warms; first PDF/Markdown/HTML content no worse than the existing React viewer's measured baseline on the same device and fixture (proposed within 10%), with no blank screen |
| Memory                         | No OOM on the phase 0 large fixtures (12 MP image, 200-page PDF, 4K clip) on the RMX3195; page/image/thumbnail caches bounded and released on stop/trim                                                                                    |
| Interaction                    | No dropped frame greater than 2 during standard scroll/zoom or playback control on the RMX3195, following the existing native budget                                                                                                       |
| Baseline profile               | New activity startup is covered by the generated baseline profile and the packaged profile is verified in the release artifact                                                                                                             |

Rules that protect those budgets: no WebView in the native path; WebView created lazily and only in
the document host; no full-file byte arrays for large files; sampled image decoding and page-windowed
PDF rendering; bounded thumbnail/cache retention; no blocking I/O on the main thread; no UI rebuild
per media tick; cancellation of work when the viewer closes.

## Work order

Each phase is one or more pull requests. A phase does not start until the previous phase's evidence
is recorded here and the owner has the release note; the manifest's broad Open-with claim ships only
when phase 1 has passed. Implementation pull requests touching `android/**` carry the required
Arabic user-facing release note under `## Release note`.

### Phase 0 — Spike, dependency audit and measured baseline

- Audit and pin the current stable dependencies: Media3 1.11.1 Compose UI, Coil 3.7.0, Compose/
  Activity versions, the light palette emission from `shared/tokens/tokens.json`, and the bundled
  document-renderer assets (PDF.js, GFM renderer, Office extractor).
- Prove the risky mechanics on the reference phone and any available API 26/28/36 or 16 KB
  emulator/device: streaming/Range interception into an isolated WebView; WebView data-directory
  isolation and API 26-27 fallback; Media3 extraction for MKV/MOV/AVI/3GP/OPUS/AMR;
  HEIC/HEIF/TIFF/SVG decoders; APK archive metadata/signature access and system install; Office
  local parsing; 16 KB alignment audit.
- Measure the current release APK, launch/first-content baseline, memory and WebView behaviour; set
  the final budgets and record any format that must remain an explicit unsupported state.
- Exit: ADR accepted; dependency licences and 16 KB/page-size status recorded; the specific format
  matrix and API 26-27 decision approved; no viewer intent filter is merged in this phase.

### Phase 1 — Native host and native file classes

- Add the exported `FileViewerActivity`, explicit shortcuts/picker doors, intent/URI validation,
  the `ViewerFormat` classifier, the native Compose chrome/state machine and the job/rerun policy.
- Draw PNG/JPEG/WebP/GIF/BMP/AVIF (plus the formats phase 0 proves), text and `.env` including
  masked values, edit/save/Save As, unknown-file fallback, info sheet, error/retry states and
  conditional actions.
- Add the viewer-local English/Arabic strings, direction, light/dark/system theme from generated
  tokens, edge-to-edge/insets, predictive back, accessibility semantics and viewer-private
  recents/resume store with backup exclusion.
- Exit: Open with and Share from Files/Downloads/a browser/emulators; single and multi-file
  validation; no new storage permission; offline open; `.env` edit round-trip; `FLAG_SECURE` and
  recents exclusion; API 26 and 36 screens; baseline launch/profile evidence.

### Phase 2 — Native audio and video

- Upgrade to the verified Media3 release and build the Compose media surface; add the viewer's own
  `MediaSessionService`, notification channel and lock-screen controls; background audio, video
  PiP, pacing/speed, seek, captions, queueing, resume and system-player fallback.
- Cover the media matrix from phase 0 and show explicit unsupported states for containers/codecs
  that do not pass. Do not destabilise the existing Quran and chat-audio services or change their
  session ids.
- Exit: local offline playback, notification permission denied path, background/lock-screen
  controls, PiP enter/exit on API 31+ and legacy PiP on 26-30, queue/resume, no service leak after
  task removal, memory and start numbers recorded.

### Phase 3 — Isolated document host

- Add the `:fileviewer` activity/process, `WebView.setDataDirectorySuffix` on API 28+, the
  no-bridge/no-cookie/no-network WebView configuration and the request-interception streamer with
  bounded Range support; produce the self-contained document-renderer assets from the existing web
  toolchain without pulling in the app provider stack.
- Implement PDF.js (existing controls and password/search/thumbnail behaviour), HTML/SVG sandbox
  with per-file opt-in, GFM Markdown with source toggle, local Office extraction, folder-tree
  browsing and relative assets, ZIP-bundle limits, and the WebView floor/outdated-WebView state.
- Exit: security tests for navigation/redirect/file/network/bridge/cookie isolation; hostile and
  oversized fixtures; offline PDF/HTML/Markdown/Office; API 26-27 reduced-isolation evidence or
  owner decision; PDF/HTML/Markdown/Office rendering and accessibility checks.

### Phase 4 — APK inspection and installation

- Implement archive metadata, permissions, SDKs, components, icon/label, sizes, SHA-256 and signing
  certificate display; split-set selection and handling; invalid/oversized/malformed archive states.
- Add the explicit system-installer flow with confirmation, temporary content grant, "Install
  unknown apps" refusal path and cleanup on cancel/failure. No silent install path is written.
- Exit: security review of the inspector and installer; hostile APK fixtures; install, cancel,
  permission-denied, wrong-signer/update and split-set cases on device; release note describing the
  user-visible action; Play-distribution impact recorded as a decision, not assumed.

### Phase 5 — Complete entry points and delivery gate

- Add `ACTION_SEND_MULTIPLE`, folder browser entry, explicit remote URL open, per-file offline
  download shelf/quota/clear, print/save/share/open-with polish, default-app shortcut, and the
  viewer's settings (language, theme, clear recents/cache/downloads).
- Finish adaptive large-screen/foldable layout, edge-to-edge on every screen, TalkBack and 200% font
  pass, reduced motion, baseline profile and release-size gate. Run the owner phone pass and any
  available API 36/16 KB device pass; record the final APK size and each budget in this document.
- Exit: every entry point exercised from a real caller; all local formats in airplane mode; remote
  URL and offline download round-trip; remove/disable nothing existing; adb-free evidence recorded;
  Arabic release note present; all relevant repo gates green.

### Phase 6 — Convergence with the in-app web viewer (follow-on)

- After phases 0-5, add a Capacitor/native bridge so Android file doors used by chats, the
  assistant, Community and generated exports can ask the native viewer to open the same file. One
  shared capability/fixtures table keeps Kotlin and TypeScript classification aligned; the website
  keeps the React viewer.
- Preserve ADR-0246: no private chat bytes become persistent just to reach the native viewer; use a
  transient grant/stream for those items, and keep the existing web viewer intact for browsers and
  fallback. Switch doors only after measured parity; do not delete the React viewer in this plan.

## Evidence and gates

- **JVM tests:** classifier/extension/magic-byte table, intent/URI sanitizer, display-name and
  capability rules, `.env` mask/save diff and failure paths, APK metadata formatting, recents
  exclusion/backup rules, renderer dispatch fixtures. Keep these beside the code as the repo does.
- **Compose/Robolectric UI tests:** every viewer state in Arabic/English and light/dark at 320 dp,
  393 x 852 and a large-screen width; focus order, semantics, 200% font, RTL/LTR and action sets.
- **Instrumented/device tests:** real SAF/chooser/share calls; `content://` grant propagation;
  WebView no-bridge/no-cookie/network-block assertions; background/PiP/notification behaviour;
  APK install/cancel/refusal; process death and grant loss; Android 16 predictive back and insets.
- **Security tests:** hostile HTML/SVG/Markdown, redirects, malformed PDFs, zip bombs/Office
  documents, oversized images/audio/video, path-like display names, APK signer/split malformed
  fixtures, no logs containing file data.
- **Performance evidence:** RMX3195 measurements and any available API 36 16 KB check; APK size
  delta, first frame, content start, memory, jank and baseline-profile verification. The owner's
  phone pass is the final acceptance; the VPS cannot replace it with an emulator.
- **Repository gates:** only those the diff touches (typecheck, lint/format, Android JVM/unit tests,
  the native asset/bundle budget patterns, release config/manifest checks), plus the required
  Arabic release note. Do not run the full web test suite locally for an Android docs/code change.

## Risks

| Risk                                                           | Mitigation / owner gate                                                                                                                                                                                                                       |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A malformed file exploits a parser or the document host        | Native renderers receive typed streams; WebView has no bridge/session/file/network access; fuzz/hostile fixtures; security gate before phase 4 install and before the manifest claim ships                                                    |
| Universal `*/*` pollutes every chooser and invites wrong picks | First frame is always a useful native state; classifier fails closed; unsupported screen gives Share/Save/Open elsewhere; if noise is unacceptable the owner can restrict the filter before release, at the cost of the universal requirement |
| API 26-27 cannot provide equivalent WebView isolation          | Phase 0 proves or disproves it; owner chooses raising the document floor to API 28 or a native fallback; no silent weakening                                                                                                                  |
| TIFF/HEIC/AVI/exotic codecs are unavailable or costly          | Phase 0 licence/security/16 KB audit; explicit unsupported state with hand-off if a decoder fails the gate; do not bundle unvetted native libraries                                                                                           |
| APK installation triggers Play policy or security exposure     | System installer only, explicit confirmation, hashes/certs shown; direct distribution matches the existing self-update channel; a Play variant needs a separate policy decision                                                               |
| APK size crosses the 50 MB upload ceiling                      | Budget every dependency/document asset; no heavy codecs/engine duplicate; phase 0 measures the delta; current 22.27 MB leaves limited but real headroom                                                                                       |
| WebView startup/memory makes documents feel slow               | Only document formats pay Chromium; native shell draws first; lazy creation; stream/Range and bounded caches; baseline measurement requires no regression vs existing viewer                                                                  |
| `.env` save truncates or corrupts a real secrets file          | Edit only on explicit request; Save only with write grant or Save As; temporary backup/restore and failure reporting; never autosave; tests cover permission removal, full storage and provider refusal                                       |
| Recents leak filenames or positions                            | Local-only private store excluded from backup; no bytes; `.env`/credentials/APK excluded; clear action and sign-out clear; no logs or URL credentials                                                                                         |
| Localization/light theme spreads into the existing app shell   | Viewer-local resources and generated palette; app shell remains dark Arabic; app-wide change is a separate ADR                                                                                                                                |
| Convergence regresses the existing web viewer                  | Phase 6 is separate, measured and reversible; React viewer remains the browser renderer; ADR-0246 privacy rule is a hard gate                                                                                                                 |
