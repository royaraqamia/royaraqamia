import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Android shell ships its own document.
 *
 * `server.url` is deliberately unset (ADR-0281, phase 1 of
 * `docs/mobile/bundled-app.md`): the WebView boots `https://localhost`, which
 * Capacitor serves from `webDir`, so a cold start paints the APK's copy without
 * asking the network. The document is the app target's build — the same React
 * tree compiled a second time by `npm run native:build`, which `android:sync`
 * runs first.
 *
 * Nothing here points the shell at a dev server any more: a URL that is
 * configured in this file is a URL the release build loads, and the whole point
 * of the target is that release has no such URL. Use `npm run native:build` and
 * a local copy of `capacitor-web/` instead.
 *
 * `allowNavigation` stays: a remote route opens in the same WebView as a
 * crossing, and without the allowlist Capacitor would hand it to the system
 * browser.
 */

const config: CapacitorConfig = {
  appId: 'com.royaraqamia.app',
  appName: 'رؤيَة رقَميَّة',
  // The app target's output (`npm run native:build`). `unavailable.html` and
  // `needs-connection.html` live here too and are not the build's to delete.
  webDir: 'capacitor-web',
  server: {
    allowNavigation: ['royaraqamia.com', '*.royaraqamia.com'],
    // Capacitor loads this local page from `https://localhost/unavailable.html`
    // when a main-frame navigation fails, and when the installed System WebView
    // is below `minWebViewVersion` — before the site is requested at all. It is
    // bundled through `webDir`, so it works in airplane mode (ADR-0067); since
    // 2026-10-30 it paints a blank themed page and nothing else.
    errorPath: 'unavailable.html',
  },
  android: {
    // The site is HTTPS with a strict CSP; allowing mixed content or cleartext
    // would only widen the attack surface of the WebView.
    allowMixedContent: false,
    // Deliberately absent: `captureInput` (Capacitor's default is off) swaps the
    // WebView's own IME connection for a plain `BaseInputConnection`, and then an
    // Arabic edit made mid-text is committed at the end of the field instead of
    // at the caret. It is a shell-only breakage, so no page code can see it —
    // `docs/mobile/android-shell.md` records the symptom and the cause.
    backgroundColor: '#121216',
    // A developer's `android:apk` wants `chrome://inspect`; a release must never
    // offer it. The release paths force `NODE_ENV=production` before `cap sync`
    // and then read the generated config back (`scripts/android-config-guard.mjs`),
    // so an inherited environment cannot ship an inspectable WebView (issue #398).
    webContentsDebuggingEnabled: process.env.NODE_ENV !== 'production',
    // The floor the site itself is built for: Next.js 16 supports Chrome 111+,
    // and Tailwind 4 needs the same baseline. The shipped chunks also use
    // ES2022 class fields and static blocks, which WebView 83 cannot parse
    // (`docs/mobile/android-shell.md`). Below this, Capacitor loads
    // `server.errorPath` instead of a page that would render but never hydrate.
    minWebViewVersion: 111,
  },
  plugins: {
    // No splash plugin: the splash is the launch theme
    // (`android/app/src/main/res/values/styles.xml`), drawn by the platform on
    // Android 12+ and by `core-splashscreen` below it. The plugin only ever drew
    // its own dialog on API <= 30, for a fixed 1200ms that had no relationship to
    // when this remote-URL shell's WebView was ready — see issue #212.
    StatusBar: {
      // The site owns its own header, so it must not be drawn under the status
      // bar — overlaying it would put the navbar's first row beneath the clock.
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#121216',
    },
  },
};

export default config;
