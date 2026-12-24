# 0304. Attachments open in one door, with native PDF fallback and fast viewer paths

**Status:** accepted 2026-12-24. Extends
[ADR-0246](0246-one-viewer-draws-every-file-inside-the-app.md),
[ADR-0297](0297-the-device-file-viewer-is-native-with-isolated-renderers.md) and
[ADR-0254](0254-chat-audio-floats-on-one-player.md). Work order:
[file-viewer.md](../mobile/file-viewer.md).

## Context

The December 2026 device pass left four attachment gaps visible:

- A chat PDF with a malformed embedded font rendered overlapping Arabic text on
  the website, and a PDF page inside the Android WebView ended on
  «تعذّر عرض هذه الصفحة». Chat and generated PDFs deliberately stayed on the
  React reader inside the shell when they had a server page-picture fallback;
  the React reader started in server-picture mode for every such PDF, paying a
  PDF.js worker load plus one server render per page.
- The native file viewer only received `url`, `data` and `text` bridge sources.
  A local `File` (a composer pick) became a base64 data URL capped at 8 MiB, and
  a URL was downloaded completely before the viewer activity opened. The
  Android door also refused the `file` kind, composer uploaded/restored tiles
  were not clickable, and pending/draft message rows had no open action.
- The floating chat audio player's waveform drew 40 fixed 2 px flex spans with
  a 10% minimum height at the start of the row, so quiet peaks became dots and
  the shape did not fill a wide bar.
- The owner's review and a December 2026 comparison with mature viewers:
  Teams moved thumbnail warmup ahead of the viewport with
  bounded, cache-aware concurrency; Gamma and Dropbox paint a server page image
  only as a fallback while range requests bring the vector page in; Expensify
  keeps the thumbnail on screen until the original arrives instead of flashing
  a spinner; WhatsApp/Telegram store a small waveform shape with the message
  and draw a fixed pitch baseline rather than decoding on every scroll.

## Decision

1. **Every kind on every surface goes through the same door.** `file` joins the
   native capability table alongside image, audio, video, PDF, document and
   code; unknown files get the native honest fallback (share/save/open
   elsewhere). Composer local files, restored draft uploads, pending/draft
   message bubbles, member/assistant/specialist threads, generated files and
   Community media all use that door on Android; browsers keep the React viewer.
2. **The native door streams bytes instead of buffering one data URL.** A
   `begin`/`append`/`finish` bridge protocol opens the viewer activity at once
   on a pending FileProvider URI, streams bounded 512 KiB base64 chunks into the
   transient session (the old 8 MiB single-call limit no longer gates composer
   picks), and marks the file ready only after every byte lands. URL opens also
   start the native loading state before the bounded background download.
   Sessions remain transient and are removed when the viewer closes or expires.
3. **No new persistent copy of private chat bytes.** Native opens reuse the
   Local Store's existing 250 MiB media cache and an in-memory session; bytes
   are handed to the viewer through its transient cache only. First opens of
   uncached files show the native loading shell rather than a silent wait.
4. **Android PDFs stay in the native viewer.** PDFium remains the primary
   renderer. If PDFium cannot open or render a page, the same viewer opens the
   isolated `:fileviewer` process running bundled PDF.js offline with path-glyph
   rendering; the React PDF reader no longer runs inside the Android shell for
   chat or generated PDFs.
5. **The website renders vector pages first.** `ViewerPdf` starts in PDF.js
   vector mode with `disableFontFace` and the bundled standard-font data,
   matching the Node path renderer that server previews use. Large documents
   fetch by range without eager auto-fetch. Server page pictures remain a
   per-page automatic fallback and an explicit toolbar toggle when a page
   fails; they are no longer the default for every chat PDF.
6. **Reopening a picture does not flash a spinner.** A bounded in-memory set of
   painted image URLs starts `ViewerImage` in its ready state, and neighbour
   prefetch marks loaded URLs when the bitmap arrives.
7. **The waveform is a full-width set of bars.** The scrubber uses a grid of
   equal columns, a readable minimum bar height (no 2 px dots), normalises
   unnormalised stored peaks, and keeps left-to-right progress readable in RTL.

## Alternatives rejected

- **Keep every chat PDF on the React reader inside Android.** It preserves one
  renderer but keeps the WebView page failures and per-page server-image cost
  the owner reported; native PDFium with an offline PDF.js fallback keeps the
  renderer on-device and offline.
- **A bounded native disk cache for private attachments.** Faster cold repeats,
  but it adds a persistent private copy beyond the documented Local Store cache
  and needs a separate privacy decision; the transient session plus Local Store
  reuse already removes the bridge size limit.
- **Raising the data-URL limit.** One call still builds a giant base64 string
  and a giant temporary file in memory; chunked transfer is bounded and works
  for the 25 MiB attachment ceiling.
- **Server-rendered PDF images by default.** It hides some malformed fonts but
  costs a server render and PNG download per page and still failed the page
  the owner showed; client path rendering fixes the cause and keeps the fallback
  for genuinely broken pages.

## Consequences

- A composer pick of any supported type opens the native viewer immediately on
  Android, including files over the old 8 MiB limit; a restored draft tile uses
  the same signed path route.
- Pending and draft bubbles become openable with local previews; sending does
  not lose the entry point when the server row replaces the optimistic line.
- Android PDFs that PDFium cannot draw move to the isolated offline PDF.js
  reader automatically; PDFium stays the default for normal files.
- Website PDFs draw on the client worker, with server pictures reserved for
  failures and the manual toggle; standard-font data is served from our origin.
- The APK gains the bundled document-host PDF.js chunk and standard fonts; the
  native budget is updated deliberately for that asset growth.
