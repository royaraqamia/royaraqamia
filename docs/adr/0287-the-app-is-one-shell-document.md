# The app is one shell document

**Status:** accepted 2026-12-17. Supersedes the per-route document build of
[ADR-0281](0281-the-android-app-ships-the-bundled-web.md) and the document-per-route crossing
assumption of [ADR-0284](0284-the-crossing-is-chosen-before-it-is-measured.md). Work order:
[bundled-app.md](../mobile/bundled-app.md).

## Context

The bundled app built one HTML document per route pattern and each differing path was a full
`location.assign` navigation in the WebView. Every tab, detail page and Back press therefore tore
down the current document, rebuilt React and the whole `AppProviders` stack, and showed the WebView
background while the next document's HTML, JS and CSS arrived. Even a visited route whose rows were
already in the device tier flashed a dark frame and a skeleton.

## Decision

1. **One member shell document.** `app-native/entries/shell` is the only app document: one HTML
   file at `capacitor-web/index.html`, one React root and one persistent `AppProviders` mount. The
   diagnostics instrument stays a separate document at `/diagnostics`.
2. **Client-side route changes.** Every bundled path is a `history.pushState`/`replaceState` change
   handled by `app-native/shell-router.tsx`; only remote routes and external URLs cross to the live
   origin. `app-native/route-registry.tsx` lazily loads each route view and its stylesheet.
3. **The previous screen stays until the next chunk is ready.** Route loading never swaps the
   screen for a skeleton; route chunks and styles are prefetched on intent.
4. **State survives.** Providers, session, chrome, the in-memory read cache and loaded route chunks
   stay alive across member routes. `useCachedRead` memory entries and the Local Store's snapshots
   paint visited screens immediately.
5. **Back is the router's.** Native Back asks the shell for its history index; same-document history
   uses `history.back()`, the root exits, and non-router documents keep the WebView history path.
6. **The frame is the product's colour.** The WebView, window and inline shell background all use
   the site's `#121216` background token, so no dark/black frame is exposed at launch or on a remote
   crossing.

## Consequences

- The bundle has two HTML files instead of one per route; all member screens share one shell and the
  route table is the one route manifest.
- A published bundle that carries only the shell needs a shell version that understands it; the
  bundle channel's `minShellVersionCode` floor and the APK upgrade's bundle reset enforce that.
- Sensitive reads still hydrate asynchronously after a cold process start; the single shell removes
  the loading flash for visited routes within the running process, not the at-rest security rule.
