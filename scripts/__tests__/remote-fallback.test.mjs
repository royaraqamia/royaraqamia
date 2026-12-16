import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { NEEDS_CONNECTION_COPY } from '../../frontend/ui/shared/needs-connection-copy';

/**
 * The remote route's needs-connection state (#2512, ADR-0284).
 *
 * A failed main-frame navigation to the live origin used to land on Capacitor's
 * blank `unavailable.html`. MainActivity now loads `needs-connection.html` from
 * the bundle with the failed URL, and the page retries it when the radio
 * returns. These assertions keep the native wiring, the page and the shared copy
 * in step without needing an Android build on the box.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const activity = readFileSync(
  join(ROOT, 'android/app/src/main/java/com/royaraqamia/app/MainActivity.java'),
  'utf8'
);
const page = readFileSync(join(ROOT, 'capacitor-web/needs-connection.html'), 'utf8');
const helper = readFileSync(
  join(ROOT, 'android/app/src/main/kotlin/com/royaraqamia/app/shell/RemoteFallback.kt'),
  'utf8'
);
const nativeBuild = readFileSync(join(ROOT, 'scripts/native-build.mjs'), 'utf8');

describe('the remote route needs-connection page (#2512)', () => {
  it('wires a failed live-origin main frame to the local page, not the blank errorPath', () => {
    expect(activity).toContain('RemoteFallback.pageUrlFor(request.getUrl().toString())');
    expect(activity).toContain('request.isForMainFrame()');
    expect(activity).toContain('view.loadUrl(fallback);');
    expect(activity).toContain('super.onReceivedError(view, request, error);');
    expect(helper).toContain('LIVE_HOST = "royaraqamia.com"');
    expect(helper).toContain('https://$LIVE_HOST');
    expect(helper).toContain('BUNDLED_ORIGIN = "https://localhost"');
    expect(helper).toContain('PAGE = "needs-connection.html"');
    expect(helper).toContain('target.scheme');
    expect(helper).toContain('target.rawUserInfo');
  });

  it('is a tracked bundle asset the native build never deletes', () => {
    expect(nativeBuild).toContain("entry === 'needs-connection.html'");
    expect(nativeBuild).toContain('needs-connection.html is missing');
    const gitignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toContain('!/capacitor-web/needs-connection.html');
  });

  it('carries the shared needs-connection words and retries only our live origin', () => {
    expect(page).toContain(NEEDS_CONNECTION_COPY.title);
    expect(page).toContain(NEEDS_CONNECTION_COPY.retry);
    expect(page).toContain("var LIVE_ORIGIN = 'https://royaraqamia.com';");
    expect(page).toContain('if (url.origin === LIVE_ORIGIN) target = url.toString();');
    expect(page).toContain("getElementById('retry')");
    expect(page).toContain("addEventListener('click', reopen)");
    expect(page).toContain("addEventListener('online', reopen, { once: true })");
    expect(page).toContain('window.location.assign(target)');
    expect(page).not.toContain('http://');
    expect(page).not.toContain('fetch(');
  });
});
