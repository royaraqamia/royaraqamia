# The keyboard runs in its own process

ADR-0219 put a real IME inside the APK and kept the shell's `RoyApplication`
as the process entry point. The engine resolves every manager through
`Context.florisApplication()`, which ends at a reference only
`FlorisApplication.onCreate` sets, so once the IME was actually selected it
constructed `FlorisImeService` and threw before drawing a key; Android fell back
to the previous keyboard. The same path also left `FlorisPreferenceStore`
uninitialised and still called `dummyAdd` from the Rust library this fork does
not compile, which is an `Error` the old `catch (Exception)` could not contain.

Three facts shaped the fix. The engine's setup is process-wide and must finish
before any component reads a preference. Jetpack DataStore is single-process, so
one process has to own `FlorisPreferenceStore`. And a keyboard crash must not
take the WebView that is typing into it down as well.

## Decision

1. **The engine's components run in `:ime`.** `FlorisImeService`, the spell
   checker and `FlorisAppActivity` all declare `android:process=":ime"`, so the
   IME, its settings and the engine they share live in one process with one
   Application and one preference store.
2. **One Application class, extended.** `RoyApplication` extends
   `FlorisApplication`. `FlorisApplication.onCreate` records the reference and
   nothing else; `ensureEngineReady()` runs the one-time setup and is idempotent.
   The IME, the spell checker and the settings activity call it before they read
   a preference. The app process never does, so the shell's 550 ms cold start
   pays nothing for the engine.
3. **The engine no longer installs its own crash handler or calls the unbuilt
   native library.** The shell owns crash reporting
   ([ADR-0066](0066-agents-stop-at-the-open-pull-request.md), #667), and
   `CrashUtility.install` would replace that handler. `dummyAdd` is gone with it.
4. **The app process may reach exactly two engine symbols.** The host class it
   extends and `RewriteCredentialStore`, which the account page writes. It must
   never open `FlorisPreferenceStore`; `scripts/__tests__/keyboard-arabic.test.mjs`
   fails the pull request if a second import appears.
5. **The locked-user branch stays.** The engine keeps `directBootAware`, and
   `ensureEngineReady()` registers for `ACTION_USER_UNLOCKED` rather than reading
   credential-protected storage before unlock.

## Why not the alternatives

- **Keep one process and start the engine in `FlorisImeService.onCreate`.** It
  would work - a jetpref `DataStore` before `initAndroid` is inert - but a crash
  in the keyboard would still kill the app that is typing into it, and nothing
  stops a future manager from reading a default value during construction.
- **Give the IME a second Application class.** Android has one Application
  class per APK, whatever the process; a second class is not declarable.
- **Start the engine in `Application.onCreate` in every process.** It restores
  the original crash and moves prefs, extension and dictionary setup onto every
  cold start, which the launch budget forbids.
- **Move the preference store to a multi-process store.** A rewrite of the
  vendored engine for a problem the process split already solves.

## Consequences

- The keyboard survives, and a keyboard crash no longer takes the document with
  it. A first focus on a cold `:ime` process is the cost; the 150 ms first-key
  gate in [the keyboard plan](../mobile/keyboard-plan.md) is what measures it,
  and the fallback - one process, init at the IME's `onCreate` - is a one-line
  manifest revert.
- The engine's preferences have one owner. An app-process feature that wants a
  keyboard setting has to cross the bridge, not read the store.
- The rewrite credential keeps working across the boundary: it is a file plus a
  Keystore key, both per-UID, and `RewriteCredentialStore` was written for this.
- `RoyApplication` now inherits the engine's lifecycle. A fork merge that adds
  work to `FlorisApplication.onCreate` must keep it out of the app process.
