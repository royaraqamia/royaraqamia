import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The shell's WebView settings and the launch numbers (#499), held to the
 * decisions that cannot be seen in a rendered frame: the WebView's own HTTP
 * cache is left at the platform's default so a launch document is the worker's
 * or the network's and never a copy the shell kept, and the launch skeleton's
 * offscreen pre-raster flag went with the skeleton (#2512).
 *
 * Checked as source text, like `launch-callbacks.test.mjs` and
 * `icon-shape.test.mjs`: the shell has no host-side test that can build an
 * Android view.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACKAGE_DIR = join(
  ROOT,
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'royaraqamia',
  'app'
);

const activity = readFileSync(join(PACKAGE_DIR, 'MainActivity.java'), 'utf8');

describe('the WebView settings', () => {
  it('does not carry the skeleton’s offscreen pre-raster flag or drop the save setting', () => {
    // The skeleton is gone with the bundled document (#2512), and the flag was
    // only there to rasterize the view under it. The last-document restore stays
    // cleared (#2508), and the settings run after the bridge exists.
    expect(activity).not.toContain('setOffscreenPreRaster');
    expect(activity).toContain('webView.setSaveEnabled(false)');
    expect(activity).toContain('installWebViewSettings(getBridge())');
  });

  it("leaves the WebView's own HTTP cache alone", () => {
    // `LOAD_DEFAULT` is the only mode in which that cache revalidates like any
    // other browser cache. A document response ships no private-cache freshness
    // (`public, s-maxage=…`, no `ETag`/`Last-Modified`), so nothing pins a build
    // there; a `LOAD_CACHE_*` mode would answer before the worker or the network,
    // which is the second cache #499 exists to keep out of the document's path.
    const sources = readdirSync(PACKAGE_DIR)
      .filter((name) => name.endsWith('.java'))
      .map((name) => [name, readFileSync(join(PACKAGE_DIR, name), 'utf8')]);
    const cacheMode = sources.filter(([, text]) => text.includes('setCacheMode'));
    expect(cacheMode.map(([name]) => name)).toEqual([]);
  });
});

describe('the launch numbers', () => {
  it('are timed from the process fork, not from a callback', () => {
    // The measurement recipe in `docs/mobile/android-shell.md` reads these lines;
    // timing from a callback would only measure the stretch after it.
    expect(activity).toContain('Process.getStartUptimeMillis()');
    expect(activity).toContain('LAUNCH_TAG = "RoyLaunch"');
    expect(activity).toContain('logLaunch("onCreate")');
    // Capacitor's logger is silenced in the production build (#1639), which is
    // the build whose launch has to be measurable on the reference phone.
    expect(activity).toContain('Log.d(LAUNCH_TAG');
    expect(activity).not.toContain('Logger.debug(LAUNCH_TAG');
  });

  it('bracket the document and the app on one fork-relative timeline', () => {
    // #1639: `shellMs` to `contentMs` is the gap the budget judges. The
    // document's own callbacks and the page's two marks have to be readable in
    // the same log or the gap cannot be attributed.
    expect(activity).toContain('logLaunch("page started")');
    expect(activity).toContain('logLaunch("page loaded")');
    expect(activity).toContain('installPerfBridge(getBridge())');
    expect(activity).toContain('new ShellPerfBridge(forkWallClockMs())');
    const bridge = readFileSync(join(PACKAGE_DIR, 'ShellPerfBridge.java'), 'utf8');
    expect(bridge).toContain('NAME = "RoyShellPerf"');
    expect(bridge).toContain('@JavascriptInterface');
    expect(bridge).toContain('"shell".equals(name)');
    expect(bridge).toContain('"content".equals(name)');
  });

  it('mark the document, which is the moment the acceptance is about', () => {
    expect(activity).toContain('logLaunch("page committed")');
    // After the `about:` guard, so an empty document's commit is not counted as
    // the site's.
    const listener = activity.slice(activity.indexOf('onPageCommitVisible'));
    expect(listener.indexOf('url.startsWith("about:")')).toBeLessThan(
      listener.indexOf('logLaunch("page committed")')
    );
  });
});
