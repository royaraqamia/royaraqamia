import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The shell + bundle wiring for the one-time origin migration (#2514, #2512):
 * the old page uploads and hands off through the native bridge, the bundled
 * document restores before the first screen, and the old page deletes only
 * after the confirmation.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const activity = read('android/app/src/main/java/com/royaraqamia/app/MainActivity.java');
const document = read('app-native/document.tsx');
const page = read('frontend/ui/migrate/migrate-page-client.tsx');
const entry = read('frontend/api/native-migrate.ts');
const runner = read('frontend/shared/local-store/migration-runner.ts');
const builder = read('scripts/native-build.mjs');

describe('the origin migration wiring', () => {
  it('starts the old origin only when it has data and attaches the hand-off bridge', () => {
    expect(activity).toContain('DeviceMigration.beginLaunch(this)');
    expect(activity).toContain(
      'DeviceMigration.launchUrl(this, DeviceMigration.hasOldOriginData(this))'
    );
    expect(activity).toContain('installMigrationBridge(getBridge())');
    expect(activity).toContain('ShellMigrationBridge.NAME');
  });

  it('stops only the bundle root before opening the old origin', () => {
    // A race on a real phone: the default bundle load's `onPageStarted` can
    // arrive after `onCreate` has already asked for the migration page. A
    // count-only guard stopped that page instead and left the app blank.
    expect(activity).toContain('if (!isBundleRoot(view.getUrl())) return;');
    expect(activity).toContain('if (stopInitialLoad[0]) {');
    expect(activity).toContain('webView.loadUrl(migrationTarget);');
  });

  it('restores before any bundled document mounts, with a visible status meanwhile', () => {
    expect(document).toContain('runBundleDeviceMigration()');
    expect(document).toContain('if (!navigating) boot();');
    expect(document).toContain('showMigrationStatus(container)');
    expect(document).toContain('نقل بيانات الجهاز');
    expect(runner).toContain('/api/device/migration/pull');
    expect(runner).toContain('/api/device/migration/confirm');
    expect(entry).toContain('/migrate?done=');
    expect(builder).toContain('buildNativeMigrate(ROOT)');
  });

  it('hands off uploaded ids and deletes only on a confirmed cleanup page', () => {
    expect(page).toContain('bridge.handoff(');
    expect(page).toContain('bridge.cleaned(');
    expect(page).toContain('handoff=1');
    expect(entry).toContain('handoff=1');
    expect(runner).not.toContain('/api/device/migration/delete');
  });
});
