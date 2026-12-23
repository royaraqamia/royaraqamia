import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The shell's half of phase 6 (#2508): the deep-link split, Back to the bundled
 * route, the cleared WebView restore, and the on-device navigation origins.
 *
 * The resolver itself is covered by `BundledRoutesTest.kt` and
 * `NavigationLogTest.kt`; these assertions keep the Android wiring that asks
 * those two questions in place.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const JAVA_DIR = join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'royaraqamia', 'app');
const activity = readFileSync(join(JAVA_DIR, 'MainActivity.java'), 'utf8');
const bridge = readFileSync(join(JAVA_DIR, 'ShellPerfBridge.java'), 'utf8');

describe('the bundled shell crossings (#2508)', () => {
  it('splits an owned deep link to its bundled document and keeps remote links live', () => {
    expect(activity).toContain('BundledRoutes.load(this)');
    expect(activity).toContain('bundledRoutes().bundleUrlFor(path, search, BUNDLED_ORIGIN)');
    expect(activity).toContain('return WEB_ORIGIN + path + search + hash;');
    // The same split maps a clean local route back to its document on reload
    // and Back, and crosses an unowned local route to the live origin.
    expect(activity).toContain('installBundledNavigationClient(getBridge())');
    expect(activity).toContain('shouldInterceptRequest');
    expect(activity).toContain('liveUrlFor(target)');
    // A clean bundled route is served through the request interceptor rather
    // than a re-entrant `loadUrl` from inside the navigation callback.
    expect(activity).toContain('Let the WebView request the clean route');
    expect(activity).not.toContain('view.loadUrl(mapped);');
  });

  it('returns Back to the last bundled route, then the root', () => {
    expect(activity).toContain('lastBundledUrl = url;');
    expect(activity).toContain('if (last != null && sameOrigin(last, appUrl)) return last;');
    expect(activity).toContain('clearHistoryOnReturn = true;');
    expect(activity).toContain('view.clearHistory();');
  });

  it('clears the last-document restore and does not replay an old launch intent', () => {
    expect(activity).toContain('webView.setSaveEnabled(false);');
    expect(activity).toContain('savedInstanceState.remove(VIEW_HIERARCHY_STATE);');
    expect(activity).toContain('restoring = savedInstanceState != null;');
    expect(activity).toContain('if (creating && restoring) return;');
  });

  it('records each navigation origin on the device and exposes it to diagnostics', () => {
    expect(activity).toContain('installNavigationTracking(getBridge())');
    expect(activity).toContain('NavigationLog.record(MainActivity.this, url);');
    expect(activity).toContain('perfBridge.setNavigationSource(this::navigationOriginsJson);');
    expect(bridge).toContain('@JavascriptInterface');
    expect(bridge).toContain('public String navigationOrigins()');
  });
});

describe('the bundle channel wiring (#2511)', () => {
  const store = readFileSync(join(JAVA_DIR, 'ShellBundleStore.java'), 'utf8');
  const document = readFileSync(join(ROOT, 'app-native', 'document.tsx'), 'utf8');
  const snapshot = readFileSync(
    join(ROOT, 'app-native', 'entries', 'diagnostics', 'snapshot.ts'),
    'utf8'
  );
  const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'bundle-release.yml'), 'utf8');

  it('boots from the active bundle directory and keeps the APK assets as fallback', () => {
    expect(activity).toContain('ShellBundleStore.boot(this, BuildConfig.VERSION_CODE)');
    expect(activity).toContain('new ServerPath(ServerPath.PathType.BASE_PATH');
    expect(store).toContain('previous');
    expect(store).toContain('never the live origin');
    expect(document).toContain('documentReady');
    expect(document).toContain('notifyReady');
    expect(bridge).toContain('public void documentReady()');
  });

  it('lets diagnostics name the running bundle', () => {
    expect(bridge).toContain('public String runningBundle()');
    expect(activity).toContain('ShellBundleStore.diagnosticsJson');
    expect(snapshot).toContain('runningBundle?: () => string');
    expect(snapshot).toContain('bundle: readBundleFacts(rawBundle)');
  });

  it('publishes a bundle through its own manual workflow and origin route', () => {
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('scripts/android-bundle.mjs');
    expect(workflow).toContain('public/android/latest.json');
    // The android bucket allows the APK MIME and octet-stream, not application/zip.
    expect(workflow).toContain('Content-Type: application/octet-stream');
    expect(workflow).not.toContain('Content-Type: application/zip');
  });

  it('gives both native builds the public site and Supabase values', () => {
    const shellRelease = readFileSync(
      join(ROOT, '.github', 'workflows', 'android-release.yml'),
      'utf8'
    );
    for (const file of [workflow, shellRelease]) {
      expect(file).toContain('NEXT_PUBLIC_SITE_URL: https://royaraqamia.com');
      expect(file).toContain('NEXT_PUBLIC_SUPABASE_URL: https://ievboaylytxgtijconak.supabase.co');
      expect(file).toContain(
        'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: sb_publishable_S6OJdmRtfmL_trKAY1ypqQ_WZYRjVK2'
      );
      expect(file).toContain('NEXT_PUBLIC_WHATSAPP_PHONE:');
    }
  });
});
