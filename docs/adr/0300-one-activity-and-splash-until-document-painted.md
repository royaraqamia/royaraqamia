# One activity, and the splash waits for the document's first painted frame

The launcher (`ShellActivity`) drew a plain Compose frame, dismissed the platform splash on that
empty frame, and then launched `MainActivity` for the Capacitor WebView. The WebView's cold start
therefore happened after the splash was gone and was exposed as a blank black window between the
logo and the homepage.

## Decision

- `ShellActivity` extends `MainActivity`: the launcher is the document activity, in one window.
  There is no second activity, no `WebSurface` hand-off and no activity transition on a cold start.
- The splash is installed by `ShellActivity` and held with
  `setKeepOnScreenCondition { !isContentReadyForSplash() }` until the bundled document calls
  `RoyShellPerf.documentReady()` after its first painted frame. A remote or static fallback page
  marks ready on its committed frame, with a bounded commit fallback and a hard timeout so the
  splash can never hang.
- The update card remains Compose (`ShellUpdatePrompt`) but is drawn as an overlay in the same
  activity; a manifest floor or offer no longer brings a second shell activity forward.
- Every app window uses `@color/roy_launch_background` (`#121216`) as its background, including the
  launch theme and the WebView, so any unavoidable gap is the app's surface rather than platform
  black.

## Consequences

Keeping 100% web UI parity, the WebView remains the only renderer and the bundled document is still
the cold-start destination. The perceived cold start is the splash held until the real destination
paints; the total launch time is unchanged or slightly lower because the second activity and its
hand-off are gone.
