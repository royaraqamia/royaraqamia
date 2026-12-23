import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The launcher is the document activity, and the splash waits for the document
 * (#647, ADR-0105, ADR-0300).
 *
 * The shell used to draw a plain Compose frame, dismiss the splash and hand the
 * route to a second Capacitor activity. That exposed the WebView boot as a blank
 * frame. Now `ShellActivity` extends `MainActivity`, so the launcher is the one
 * activity that owns the WebView, and the splash's keep-condition waits for the
 * document's own painted frame.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = join(ROOT, 'android', 'app', 'src', 'main');
const SHELL = join(APP, 'kotlin', 'com', 'royaraqamia', 'app', 'shell');
const JAVA = join(APP, 'java', 'com', 'royaraqamia', 'app');

const manifest = readFileSync(join(APP, 'AndroidManifest.xml'), 'utf8');
const main = readFileSync(join(JAVA, 'MainActivity.java'), 'utf8');
const shell = readFileSync(join(SHELL, 'ShellActivity.kt'), 'utf8');
const styles = readFileSync(join(APP, 'res', 'values', 'styles.xml'), 'utf8');

/** The `<activity>` element whose name ends with [name]. */
export function activityBlock(source, name) {
  const match = source.match(new RegExp(`<activity[^>]*android:name="[^"]*${name}"[^>]*>`));
  return match ? match[0] : null;
}

describe('the launcher', () => {
  it('is the one activity, with the splash theme', () => {
    const launcher = activityBlock(manifest, 'shell.ShellActivity');
    expect(launcher, 'AndroidManifest.xml declares no .shell.ShellActivity').not.toBeNull();
    expect(launcher).toContain('android:exported="true"');
    expect(launcher).toContain('android:theme="@style/AppTheme.NoActionBarLaunch"');

    const filters = manifest.slice(manifest.indexOf(launcher));
    expect(filters).toContain('android.intent.category.LAUNCHER');
    expect(filters).toContain('android:scheme="https" android:host="royaraqamia.com"');
    expect(filters).toContain('android:scheme="https" android:host="www.royaraqamia.com"');
    expect(filters).toContain('android:scheme="royar" android:host="auth"');
  });

  it('is the only activity with a MAIN/LAUNCHER filter and there is no second document activity', () => {
    const launchers = [...manifest.matchAll(/android\.intent\.category\.LAUNCHER/g)];
    expect(launchers).toHaveLength(1);
    expect(activityBlock(manifest, 'shell.ShellActivity')).not.toBeNull();
    expect(activityBlock(manifest, '.MainActivity')).toBeNull();
  });

  it('makes the launcher the document activity instead of handing off to a second one', () => {
    expect(shell).toContain('class ShellActivity : MainActivity()');
    expect(shell).not.toContain('document.launch');
    expect(shell).not.toContain('WebSurface');
  });

  it('holds the splash until the document has painted its first frame', () => {
    expect(shell.indexOf('installSplashScreen()')).toBeGreaterThanOrEqual(0);
    expect(shell.indexOf('installSplashScreen()')).toBeLessThan(
      shell.indexOf('super.onCreate(savedInstanceState)')
    );
    expect(shell).toContain('setKeepOnScreenCondition { !isContentReadyForSplash() }');
    expect(main).toContain('protected boolean isContentReadyForSplash()');
    expect(main).toContain('protected void markContentReady(String source)');
    expect(main).toContain('markContentReady("document")');
    expect(main).toContain('perfBridge.setBootListener');
    expect(main).toContain('documentReady');
    expect(main).toContain('SPLASH_FALLBACK_MS');
    expect(main).toContain('COMMIT_FALLBACK_MS');
  });

  it('paints the splash, the window and the WebView in the same colour', () => {
    const launch = /<style name="AppTheme\.NoActionBarLaunch"[^>]*>([\s\S]*?)<\/style>/.exec(
      styles
    );
    expect(launch, 'values/styles.xml: no AppTheme.NoActionBarLaunch theme').not.toBeNull();
    expect(launch[1]).toContain(
      '<item name="windowSplashScreenBackground">@color/roy_background</item>'
    );
    const normal = /<style name="AppTheme\.NoActionBar"[^>]*>([\s\S]*?)<\/style>/.exec(styles);
    expect(normal, 'values/styles.xml: no AppTheme.NoActionBar theme').not.toBeNull();
    expect(normal[1]).toContain(
      '<item name="android:windowBackground">@color/roy_launch_background</item>'
    );
    expect(main).toContain('webView.setBackgroundColor');
  });

  it('keeps the update card as an overlay on the same activity', () => {
    expect(shell).toContain('ShellUpdatePrompt');
    expect(shell).toContain('ComposeView');
    expect(shell).toContain('addView');
    expect(shell).not.toContain(
      'startActivity(\n            Intent(this, ShellActivity::class.java)'
    );
  });

  it('routes every deep link the manifest accepts', () => {
    expect(manifest).not.toContain('android:scheme="http"');
    const deepLink = readFileSync(join(SHELL, 'DeepLink.kt'), 'utf8');
    expect(deepLink).toContain('const val SCHEME = "royar"');
    expect(deepLink).toContain('const val HOST = "royaraqamia.com"');
    expect(deepLink).toContain('const val WWW_HOST = "www.$HOST"');
  });

  it('keeps off-site links in a Custom Tab and canonicalises the www alias', () => {
    const externalLinks = readFileSync(join(SHELL, 'ExternalLinks.kt'), 'utf8');
    expect(externalLinks).toContain('fun opensInCustomTab');
    expect(main).toContain('ExternalLinks.opensInCustomTab');
    expect(main).toContain('CustomTab.INSTANCE.open(MainActivity.this, target.toString())');
    expect(main).toContain('canonicalWwwUrl');
    expect(main).toContain('WWW_WEB_HOST.equalsIgnoreCase(uri.getHost())');
  });
});
