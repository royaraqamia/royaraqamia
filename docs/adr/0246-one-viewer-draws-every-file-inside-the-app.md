# 0246 One viewer draws every file inside the app

> **Amended by [ADR 0297](0297-the-device-file-viewer-is-native-with-isolated-renderers.md).**
> The React viewer remains the browser and bundled-document renderer and its privacy rules still
> govern in-app chat files; OS-opened device files use the separate native viewer, so "one viewer"
> no longer covers every Android file surface.

Date: 2026-12-07

## Context

A chat attachment could be drawn inline only when it was a raster picture or a
voice note (`chatAttachmentIsInlineImage`, `VoiceNotePlayer`). A PDF, an office
document, a video, a code file or any other attachment was a download chip: a
tap navigated to a signed storage URL and handed the file to another app. The
same split existed outside chats, where generated media, post pictures and tool
output each had their own renderer. The member left the app to read their own
file.

The Android shell loads the live site in its WebView, so a "native" reader here
means a renderer the app owns and draws itself, not a second Kotlin screen for
each file type. A second client would also fall under the parity/visual gate
(ADR-0098, ADR-0117).

## Decision

1. There is one full-screen viewer shell (`frontend/ui/viewer/file-viewer.tsx`)
   and one renderer per kind: picture, audio, video, PDF, document and code.
   The bubble keeps the WhatsApp/Telegram first state — a thumbnail, a waveform
   or a file chip — and a tap promotes the file to the viewer. Swipe moves
   between all the attachments in the thread; the toolbar forwards or
   downloads the open one.
2. The kind comes from an exact MIME allowlist in `shared/contracts/file-viewer.ts`.
   SVG, HTML and undecodeable formats never take the image path; a declared
   `image/svg+xml;charset=utf-8` stays a file. No file is ever placed in an
   iframe, an `<object>` or `dangerouslySetInnerHTML` from its bytes.
3. Nothing opened in the viewer is written to device storage. A fresh signed
   URL is resolved on open, PDF.js range-requests it, and only an object URL
   the thread's own cache already made is read. This matches the service
   worker's rule that `private`/`no-store` responses never enter Cache Storage
   (`docs/specs/offline-first.md`): a private chat is not an offline file.
4. PDF gets real pages and a PDF.js text layer. DOCX, XLSX, PPTX and ODS get
   the server's existing extractor through a new read route, under the same
   byte ceilings and bounded slot a turn uses; the browser never reimplements
   a zip/XML reader. Code gets per-line Highlight.js colouring and line
   numbers. Audio keeps seek and speed, video keeps the browser's own player.
5. A forward copies the bytes into the destination thread through the ordinary
   upload path and applies the ordinary quotas; it is never a link to a row in
   a conversation the recipient cannot read.
6. The PDF worker is copied out of the installed `pdfjs-dist` at postinstall
   (`scripts/copy-pdf-worker.mjs`) and served from our own origin, because the
   site's CSP allows `worker-src 'self' blob:` and nothing else. The worker is
   client code only; the server still uses `unpdf` for extraction.

## Alternatives rejected

- **A Kotlin viewer per file type.** It would double the surface to keep in
  step with the site and require a measured port before it could be switched
  on. The WebView can draw every one of these formats itself.
- **A generic `<iframe>` or `<embed>` over the signed URL.** It moves the
  content to another origin, ignores the type allowlist and reopens the
  content-confusion hole recorded in issue #1852.
- **An implicit on-device file cache.** It would make private chats the one
  exception to the service worker's cache boundary and leak them onto a shared
  device and into backups. If offline viewing is wanted later it must be an
  explicit per-file action with a size bound and a purge on sign-out.
- **Pixel-perfect Office layout in the WebView.** A converter heavy enough to
  reproduce DOCX/XLSX/PPTX faithfully is fragile across format variants and
  costly on the phone; the words and tables are what a member reads.

## Consequences

The viewer ships first on the chats thread and the assistant panel. Other
surfaces attach to the same shell in later changes; none needs a second
renderer. Android background audio still needs the existing native media
service pattern (`docs/mobile/android-shell.md`) and is a separate change.
