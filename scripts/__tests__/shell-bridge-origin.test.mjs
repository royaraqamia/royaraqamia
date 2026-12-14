import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The shell's JavaScript interfaces stay on the shell's document.
 *
 * `addJavascriptInterface` belongs to the WebView rather than to a page, so a
 * document from another origin would inherit the update channel, the sync
 * signal, the launch marks and — since ADR-0219 — the keyboard's state and its
 * rewrite credential. Capacitor's `allowNavigation` already refuses those loads;
 * this test holds the bridge's own second line in place.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const activity = readFileSync(
  join(
    ROOT,
    'android',
    'app',
    'src',
    'main',
    'java',
    'com',
    'royaraqamia',
    'app',
    'MainActivity.java'
  ),
  'utf8'
);

describe('the shell interfaces stay on our document', () => {
  it('guards every interface instead of attaching them for the WebView lifetime', () => {
    expect(activity).toContain('guardShellBridges(getBridge())');
    for (const name of [
      'ShellUpdateBridge',
      'ShellKeyboardBridge',
      'ShellPerfBridge',
      'ShellSyncBridge',
      'ShellAuthBridge',
      'ShellMigrationBridge',
    ]) {
      expect(activity).toContain(`removeJavascriptInterface(${name}.NAME)`);
    }
  });

  it('recognises both the live origin and a bundled document', () => {
    expect(activity).toContain('sameOrigin(url, WEB_ORIGIN)');
    expect(activity).toContain('bridge.getAppUrl()');
    // Scheme + host + port, never a string prefix: `royaraqamia.com.example`
    // must not pass for our origin.
    expect(activity).toContain('getHost()');
    expect(activity).toContain('getScheme()');
    expect(activity).toContain('effectivePort');
  });

  it('removes first, and re-attaches only when the document is ours', () => {
    const guard = activity.slice(activity.indexOf('private void applyShellBridges'));
    expect(guard).toContain('isOwnDocument(url)');
    expect(guard.indexOf('isOwnDocument(url)')).toBeLessThan(
      guard.indexOf('removeJavascriptInterface')
    );
    expect(guard).toContain('addJavascriptInterface(updateBridge');
    expect(guard).toContain('addJavascriptInterface(keyboardBridge');
    expect(guard).toContain('addJavascriptInterface(perfBridge');
    expect(guard).toContain('addJavascriptInterface(syncBridge');
    expect(guard).toContain('addJavascriptInterface(migrationBridge');
  });
});
